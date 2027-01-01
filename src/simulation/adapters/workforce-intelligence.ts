import { ApiError, type ApiResponse } from "@/contracts/api";
import type {
  AccessControlService,
  EntityRegistryService,
  TeamManagementService,
  ESSLConnectorService,
} from "@/contracts/services";
import type {
  AttendanceLeaveService,
  TasksCalendarService,
  WorkforceIntelligenceService,
} from "@/contracts/workforce";
import type { ExecutionStep } from "@/domain/financial";
import {
  WORKFORCE_QUESTIONS,
  coversReportingDay,
  shiftStarted,
  within,
  type WorkforceResult,
  type WorkforceRow,
  type UnresolvedPunch,
} from "@/domain/workforce";
import { toMillis } from "@/domain/time";
import type { SimulationRuntime } from "../runtime";
import { authorise } from "./access-control";
interface Applications {
  accessControl: AccessControlService;
  teamManagement: TeamManagementService;
  essl: ESSLConnectorService;
  entityRegistry: EntityRegistryService;
  attendanceLeave: AttendanceLeaveService;
  tasksCalendar: TasksCalendarService;
}
export function createWorkforceIntelligence(
  runtime: SimulationRuntime,
  apps: Applications,
): WorkforceIntelligenceService {
  return {
    run: (input, options) =>
      runtime.call(options, async (actor, outer) => {
        await authorise(apps.accessControl, "playground.view", outer);
        if (
          !WORKFORCE_QUESTIONS.some((q) => q.id === input.questionId) ||
          !["BUSINESS_OWNER", "WORKFORCE_MANAGER", "WORKFORCE_EMPLOYEE", "ACCOUNTANT"].includes(
            input.persona,
          ) ||
          ![
            "NORMAL",
            "ESSL",
            "ESSL_STALE",
            "ENTITY_REGISTRY",
            "ATTENDANCE_LEAVE",
            "LEAVE",
            "TASKS_CALENDAR",
            "TEAM_MANAGEMENT",
            "ACCESS_CONTROL",
            "NATIVE_ONLY",
          ].includes(input.condition)
        )
          throw new ApiError(
            "VALIDATION_FAILED",
            "Choose a supported workforce question and context.",
          );
        toMillis(input.asOf);
        const downstream = await runtime.workforceDemonstration(
          actor,
          input.tenantId,
          input.persona,
          input.asOf,
          input.condition,
        );
        const trace: ExecutionStep[] = [],
          qualifications: string[] = [];
        async function execute<T>(
          service: string,
          operation: string,
          fn: () => Promise<ApiResponse<T>>,
          count: (v: T) => number,
        ): Promise<T | null> {
          const start = performance.now();
          try {
            const response = await fn();
            trace.push({
              service,
              operation,
              status: "SUCCESS",
              sourceCount: 0,
              resultCount: count(response.data),
              durationMs: Math.round(performance.now() - start),
              correlationId: response.correlationId,
              request: { asOf: input.asOf },
              summary: "Authorised evidence retrieved within the applicable scope.",
            });
            return response.data;
          } catch (error) {
            if (
              !(error instanceof ApiError) ||
              ![
                "ACCESS_DENIED",
                "SOURCE_UNAVAILABLE",
                "ACCESS_CONTROL_UNAVAILABLE",
                "NOT_FOUND",
              ].includes(error.code)
            )
              throw error;
            const status = error.code === "ACCESS_DENIED" ? "RESTRICTED" : "UNAVAILABLE";
            const summary =
              status === "RESTRICTED"
                ? "Capability restricted; no protected evidence returned."
                : "Source unavailable; no substitute evidence used.";
            trace.push({
              service,
              operation,
              status,
              sourceCount: 0,
              resultCount: 0,
              durationMs: Math.round(performance.now() - start),
              correlationId: actor.correlationId,
              request: { asOf: input.asOf },
              summary,
            });
            qualifications.push(`${service}: ${summary}`);
            return null;
          }
        }
        const scope = await execute(
          "Access Control",
          "Evaluate workforce permissions and scope",
          () => apps.accessControl.getWorkforceScope({ asOf: input.asOf }, downstream),
          () => 1,
        );
        const result: WorkforceResult = {
          input,
          status: "COMPLETE",
          summary: "",
          rows: [],
          unresolved: [],
          coverage: [],
          trace,
          qualifications,
          correlationId: actor.correlationId,
          matchedCount: 0,
          unassessedCount: 0,
        };
        if (!scope)
          return {
            ...result,
            status: trace[0]?.status === "RESTRICTED" ? "RESTRICTED" : "UNAVAILABLE",
            summary: "Protected workforce answer withheld.",
          };
        if (scope.memberIds !== null)
          qualifications.push(
            "Results cover only your authorised employee scope; no organisation-wide absence is inferred.",
          );
        const query = { asOf: input.asOf };
        const members = await execute(
          "Team Management",
          input.questionId === "WI-05"
            ? "Retrieve authorised direct reporting relationships"
            : "Retrieve authorised employment context",
          () =>
            apps.teamManagement.getWorkforceMembers(
              { ...query, ...(input.questionId === "WI-05" ? { directReports: true } : {}) },
              downstream,
            ),
          (r) => r.length,
        );
        if (!members)
          return {
            ...result,
            status: "UNAVAILABLE",
            summary: "Workforce identities unavailable; no protected result reported.",
          };
        if (input.questionId === "WI-05" && !scope.managerId)
          qualifications.push(
            "No authorised manager reporting context is assigned to this persona.",
          );
        if (input.questionId === "WI-04") {
          const leave = await execute(
            "Attendance & Leave",
            "Retrieve approved leave indicators",
            () => apps.attendanceLeave.getApprovedLeave(query, downstream),
            (r) => r.length,
          );
          const tasks = await execute(
            "Tasks & Calendar",
            "Retrieve incomplete critical tasks due today",
            () => apps.tasksCalendar.getTasks(query, downstream),
            (r) => r.length,
          );
          if (leave && tasks)
            result.rows = members.flatMap((member) => {
              const assigned = tasks.filter((t) => t.memberId === member.memberId);
              return leave.some((l) => l.memberId === member.memberId) && assigned.length
                ? [
                    {
                      member,
                      outcome: "LEAVE_CRITICAL_TASK" as const,
                      checkIn: null,
                      evidence: [
                        "Approved leave applies to the local reporting date.",
                        "Incomplete critical tasks due on the same date; joined by native Team Member ID.",
                      ],
                      tasks: assigned,
                    },
                  ]
                : [];
            });
          else result.status = "UNAVAILABLE";
        } else {
          const attendance = await execute(
            "eSSL",
            "Retrieve reporting-day punches and source coverage",
            () => apps.essl.getPunches(query, downstream),
            (r) => r.punches.length,
          );
          result.coverage = attendance?.coverage ?? [];
          const checkIns = new Map<string, string>();
          let identityComplete = attendance !== null;
          const unresolved: UnresolvedPunch[] = [];
          // Source instances with unresolved or failed identity evidence; internal, never returned.
          const uncertainSources = new Set<string>();
          const sourceCovered = (source: { sourceInstanceId: string; namespace: string }) =>
            (attendance?.coverage ?? []).some(
              (c) =>
                c.tenantId === input.tenantId &&
                c.sourceInstanceId === source.sourceInstanceId &&
                c.namespace === source.namespace &&
                coversReportingDay(c, input.asOf),
            );
          const associations = new Map(
            (
              (await execute(
                "Entity Registry",
                "Verify authorised external identity scope for the reporting day",
                () =>
                  apps.entityRegistry.getWorkforceAssociationCoverage(
                    { asOf: input.asOf, memberIds: members.map((m) => m.memberId) },
                    downstream,
                  ),
                (r) => r.length,
              )) ?? []
            ).map((a) => [a.memberId, a]),
          );
          const cache = new Map<
            string,
            Awaited<ReturnType<EntityRegistryService["getEntity"]>>["data"] | null
          >();
          const punches = (attendance?.punches ?? [])
            .filter((p) => p.kind === "IN")
            .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
          for (const p of punches) {
            const resolved = await execute(
              "Entity Registry",
              "Resolve external identity at punch timestamp",
              () =>
                apps.entityRegistry.resolve(
                  {
                    sourceInstanceId: p.sourceInstanceId,
                    namespace: p.namespace,
                    sourceObjectType: p.sourceObjectType,
                    sourceRecordIds: [p.sourceRecordId],
                    asOf: p.at,
                  },
                  downstream,
                ),
              (r) => r.results.filter((i) => i.resolutionStatus === "RESOLVED").length,
            );
            // The trace records the actual temporal identity request, not an invented processing step.
            const step = trace.at(-1);
            if (step) step.request = { punchAt: p.at };
            const identity = resolved?.results[0];
            if (identity?.resolutionStatus === "RESTRICTED") {
              identityComplete = false;
              uncertainSources.add(p.sourceInstanceId);
              continue;
            }
            if (!identity?.entityInternalId) {
              identityComplete = false;
              uncertainSources.add(p.sourceInstanceId);
              if (resolved && scope.externalKeys === null)
                unresolved.push({
                  punch: p,
                  reason:
                    identity?.mappingStatus === "CONFLICT"
                      ? "Conflicting identity evidence"
                      : identity?.mappingStatus === "SUGGESTED"
                        ? "Suggested identity is not verified"
                        : "External identity unresolved",
                  recordKey: null,
                });
              continue;
            }
            const id = identity.entityInternalId;
            if (!cache.has(id))
              cache.set(
                id,
                await execute(
                  "Entity Registry",
                  "Retrieve authorised native Team Member reference",
                  () => apps.entityRegistry.getEntity(id, downstream),
                  () => 1,
                ),
              );
            const entity = cache.get(id),
              ref = entity?.entity.masterSourceReference;
            const member =
              ref?.sourceObjectType === "TEAM_MEMBER"
                ? members.find((m) => m.memberId === ref.sourceRecordId)
                : undefined;
            if (
              member &&
              within(p.at, member.validFrom, member.validUntil) &&
              !checkIns.has(member.memberId)
            )
              checkIns.set(member.memberId, p.at);
            // Inactive or non-direct employees are not missing evidence for authorised active members.
            if (!entity) {
              identityComplete = false;
              uncertainSources.add(p.sourceInstanceId);
            }
          }
          if (
            input.questionId === "WI-01" &&
            members.some((m) => !associations.get(m.memberId)?.complete)
          )
            identityComplete = false;
          if (!identityComplete && scope.externalKeys !== null)
            qualifications.push(
              "External identity evidence incomplete within your permitted scope; no employee attribution or negative conclusion.",
            );
          result.unresolved = unresolved;
          if (unresolved.length)
            qualifications.push(
              "Unresolved external evidence is shown separately, never attributed to a Team Member. Applicable negative conclusions remain unassessed.",
            );
          if (input.questionId === "WI-01") {
            result.rows = members.flatMap((member) => {
              const at = checkIns.get(member.memberId);
              return at
                ? [
                    {
                      member,
                      outcome: "CHECKED_IN" as const,
                      checkIn: at,
                      evidence: [
                        "Verified external identity at punch timestamp.",
                        "Earliest qualifying check-in; multiple punches counted once.",
                      ],
                      tasks: [],
                    },
                  ]
                : [];
            });
            const applicable = [
              ...(attendance?.identities ?? []),
              ...[...associations.values()].flatMap((a) => a.sources),
            ];
            const covered = applicable.length > 0 && applicable.every(sourceCovered);
            if (!covered)
              qualifications.push(
                "Attendance coverage is incomplete or missing for the reporting day; this check-in list may be partial. Verified check-ins shown remain valid.",
              );
            if (!covered || !identityComplete) result.status = "PARTIAL";
          } else {
            const identityCoveredMembers = new Set<string>();
            for (const external of attendance?.identities ?? []) {
              const resolution = await execute(
                "Entity Registry",
                "Verify applicable external identity coverage",
                () =>
                  apps.entityRegistry.resolve(
                    {
                      sourceInstanceId: external.sourceInstanceId,
                      namespace: external.namespace,
                      sourceObjectType: "EMPLOYEE",
                      sourceRecordIds: [external.sourceRecordId],
                      asOf: input.asOf,
                    },
                    downstream,
                  ),
                (r) => r.results.filter((i) => i.resolutionStatus === "RESOLVED").length,
              );
              if (!resolution) uncertainSources.add(external.sourceInstanceId);
              const id = resolution?.results[0]?.entityInternalId;
              if (!id) continue;
              if (!cache.has(id))
                cache.set(
                  id,
                  await execute(
                    "Entity Registry",
                    "Retrieve authorised native Team Member reference",
                    () => apps.entityRegistry.getEntity(id, downstream),
                    () => 1,
                  ),
                );
              if (!cache.get(id)) uncertainSources.add(external.sourceInstanceId);
              const ref = cache.get(id)?.entity.masterSourceReference;
              if (
                ref?.sourceObjectType === "TEAM_MEMBER" &&
                members.some((m) => m.memberId === ref.sourceRecordId)
              )
                identityCoveredMembers.add(
                  JSON.stringify([external.sourceInstanceId, ref.sourceRecordId]),
                );
            }
            const schedules = await execute(
              "Attendance & Leave",
              "Retrieve applicable work schedules",
              () => apps.attendanceLeave.getSchedules(query, downstream),
              (r) => r.length,
            );
            const leave =
              input.questionId === "WI-03"
                ? await execute(
                    "Attendance & Leave",
                    "Retrieve approved leave indicators",
                    () => apps.attendanceLeave.getApprovedLeave(query, downstream),
                    (r) => r.length,
                  )
                : null;
            const exceptions =
              input.questionId === "WI-03"
                ? await execute(
                    "Attendance & Leave",
                    "Retrieve approved off-site exceptions",
                    () => apps.attendanceLeave.getExceptions(query, downstream),
                    (r) => r.length,
                  )
                : null;
            for (const member of members) {
              const schedule = schedules?.find((s) => s.memberId === member.memberId);
              if (
                schedules &&
                (!schedule ||
                  !shiftStarted(schedule, input.asOf) ||
                  (input.questionId === "WI-03" && !schedule.onSite))
              )
                continue;
              if (checkIns.has(member.memberId)) continue;
              const row: WorkforceRow = {
                member,
                outcome: "UNASSESSED",
                checkIn: null,
                evidence: [],
                tasks: [],
              };
              if (
                input.questionId === "WI-03" &&
                leave?.some((l) => l.memberId === member.memberId)
              ) {
                row.outcome = "APPROVED_LEAVE";
                row.evidence.push(
                  "Approved leave indicator; confidential leave details are not retrieved.",
                );
              } else if (
                input.questionId === "WI-03" &&
                exceptions?.some((e) => e.memberId === member.memberId)
              ) {
                row.outcome = "APPROVED_OFF_SITE";
                row.evidence.push("Approved off-site assignment applies at the reporting instant.");
              } else {
                const association = associations.get(member.memberId);
                // A check-in from any verified source counts, so each one needs complete evidence.
                const applicableSources = new Set([
                  ...(schedule?.sourceInstanceIds ?? []),
                  ...(association?.sources ?? []).map((s) => s.sourceInstanceId),
                ]);
                const enough =
                  !!schedule &&
                  schedule.sourceInstanceIds.length > 0 &&
                  schedule.sourceInstanceIds.every((instance) =>
                    identityCoveredMembers.has(JSON.stringify([instance, member.memberId])),
                  ) &&
                  !!association?.complete &&
                  association.sources.every(sourceCovered) &&
                  ![...applicableSources].some((id) => uncertainSources.has(id)) &&
                  (input.questionId !== "WI-03" || (leave !== null && exceptions !== null));
                if (enough) {
                  row.outcome =
                    input.questionId === "WI-03" ? "UNEXPLAINED_MISSING" : "MISSING_CHECK_IN";
                  row.evidence.push(
                    "Shift and grace period started; applicable attendance coverage is complete.",
                    "No verified check-in in the reporting-day evidence. This is not a confirmed absence.",
                  );
                } else
                  row.evidence.push(
                    "Insufficient authorised schedule, source coverage, identity or explanation evidence; no absence conclusion.",
                  );
              }
              result.rows.push(row);
            }
          }
        }
        result.matchedCount = result.rows.filter((r) =>
          ["CHECKED_IN", "MISSING_CHECK_IN", "UNEXPLAINED_MISSING", "LEAVE_CRITICAL_TASK"].includes(
            r.outcome,
          ),
        ).length;
        result.unassessedCount = result.rows.filter((r) => r.outcome === "UNASSESSED").length;
        if (
          result.unassessedCount ||
          qualifications.some((q) => q.includes("unavailable") || q.includes("restricted")) ||
          result.coverage.some((c) => !coversReportingDay(c, input.asOf))
        ) {
          if (result.status === "COMPLETE") result.status = "PARTIAL";
        }
        result.summary = `${result.matchedCount} authorised match(es); ${result.unassessedCount} unassessed; ${result.rows.filter((r) => ["APPROVED_LEAVE", "APPROVED_OFF_SITE"].includes(r.outcome)).length} approved explanation(s). Missing check-in never establishes confirmed absence.`;
        return result;
      }),
  };
}
