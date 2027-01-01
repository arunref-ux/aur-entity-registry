import { ApiError, type CallContext, type RequestOptions } from "@/contracts/api";
import type { AccessControlService } from "@/contracts/services";
import type {
  AttendanceLeaveService,
  TasksCalendarService,
  WorkforceTeamManagement,
  WorkforceEssl,
} from "@/contracts/workforce";
import { calendarDate } from "@/domain/financial";
import {
  externalKey,
  within,
  type WorkforceQuery,
  type WorkforceScope,
  type WorkforceMember,
} from "@/domain/workforce";
import type { Permission } from "@/domain/access";
import type { SimulationRuntime } from "../runtime";
import { authorise } from "./access-control";
/** Each owning application independently obtains its permission and scope before reading records. */
async function scope(
  access: AccessControlService,
  permission: Permission,
  input: WorkforceQuery,
  options: RequestOptions,
): Promise<WorkforceScope> {
  await authorise(access, permission, options);
  return (await access.getWorkforceScope(input, options)).data;
}
const permitted = (s: WorkforceScope, id: string) =>
  s.memberIds === null || s.memberIds.includes(id);
async function activeIds(
  runtime: SimulationRuntime,
  ctx: CallContext,
  s: WorkforceScope,
): Promise<Set<string>> {
  return runtime.read(
    ctx,
    ["workforceEmployment"],
    (tx) =>
      new Set(
        tx
          .all("workforceEmployment")
          .filter(
            (e) =>
              e.tenantId === ctx.tenantId &&
              permitted(s, e.memberId) &&
              within(ctx.now, e.validFrom, e.validUntil),
          )
          .map((e) => e.memberId),
      ),
  );
}
export function createWorkforceTeam(
  runtime: SimulationRuntime,
  access: AccessControlService,
): WorkforceTeamManagement {
  return {
    getWorkforceMembers: (input, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const s = await scope(access, "workforce.team", input, downstream);
        await runtime.assertAvailable("TEAM_MANAGEMENT", ctx);
        return runtime.read(ctx, ["teamMembers", "workforceEmployment"], (tx) =>
          tx
            .all("workforceEmployment")
            .filter(
              (e) =>
                e.tenantId === ctx.tenantId &&
                permitted(s, e.memberId) &&
                within(ctx.now, e.validFrom, e.validUntil) &&
                (!input.directReports || (!!s.managerId && e.managerId === s.managerId)),
            )
            .flatMap((e) => {
              const m = tx
                .all("teamMembers")
                .find((m) => m.tenantId === ctx.tenantId && m.membershipId === e.memberId);
              return m
                ? [
                    {
                      memberId: m.membershipId,
                      name: m.name,
                      department: m.department,
                      managerId:
                        e.managerId && (e.managerId === s.managerId || permitted(s, e.managerId))
                          ? e.managerId
                          : null,
                      validFrom: e.validFrom,
                      validUntil: e.validUntil,
                    } satisfies WorkforceMember,
                  ]
                : [];
            }),
        );
      }),
  };
}
export function createWorkforceEssl(
  runtime: SimulationRuntime,
  access: AccessControlService,
): WorkforceEssl {
  return {
    getPunches: (input, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const s = await scope(access, "workforce.punches", input, downstream);
        await runtime.assertAvailable("ESSL", ctx);
        return runtime.read(
          ctx,
          ["attendancePunches", "attendanceCoverage", "esslEmployees", "sourceInstances"],
          (tx) => {
            const date = calendarDate(ctx.now);
            const punches = tx
              .all("attendancePunches")
              .filter(
                (p) =>
                  p.tenantId === ctx.tenantId &&
                  calendarDate(p.at) === date &&
                  Date.parse(p.at) <= Date.parse(ctx.now) &&
                  (s.externalKeys === null ||
                    s.externalKeys.includes(
                      externalKey(p.sourceInstanceId, p.namespace, p.sourceRecordId),
                    )),
              );
            const coverage = tx
              .all("attendanceCoverage")
              .filter(
                (c) =>
                  c.tenantId === ctx.tenantId &&
                  (s.externalKeys === null ||
                    s.externalKeys.some((k) => {
                      const a = JSON.parse(k) as string[];
                      return a[0] === c.sourceInstanceId && a[1] === c.namespace;
                    })),
              )
              .map((c) =>
                ctx.demonstration?.condition === "ESSL_STALE" ? { ...c, through: c.from } : c,
              );
            const identities = tx
              .all("esslEmployees")
              .filter((e) => e.tenantId === ctx.tenantId)
              .flatMap((e) => {
                const i = tx.get("sourceInstances", e.sourceInstanceId);
                if (
                  !i ||
                  i.tenantId !== ctx.tenantId ||
                  (s.externalKeys !== null &&
                    !s.externalKeys.includes(
                      externalKey(i.id, i.companyOrNamespace, e.employeeCode),
                    ))
                )
                  return [];
                return [
                  {
                    sourceInstanceId: i.id,
                    namespace: i.companyOrNamespace,
                    sourceRecordId: e.employeeCode,
                  },
                ];
              });
            return { punches, coverage, identities };
          },
        );
      }),
  };
}
export function createAttendanceLeave(
  runtime: SimulationRuntime,
  access: AccessControlService,
): AttendanceLeaveService {
  return {
    getSchedules: (input, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const s = await scope(access, "workforce.schedule", input, downstream);
        await runtime.assertAvailable("ATTENDANCE_LEAVE", ctx);
        const ids = await activeIds(runtime, ctx, s);
        return runtime.read(ctx, ["workforceSchedules"], (tx) =>
          tx
            .all("workforceSchedules")
            .filter(
              (r) =>
                r.tenantId === ctx.tenantId &&
                ids.has(r.memberId) &&
                r.date === calendarDate(ctx.now),
            ),
        );
      }),
    getApprovedLeave: (input, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const s = await scope(access, "workforce.leave", input, downstream);
        await runtime.assertAvailable("ATTENDANCE_LEAVE", ctx);
        await runtime.assertAvailable("LEAVE", ctx);
        const ids = await activeIds(runtime, ctx, s),
          date = calendarDate(ctx.now);
        return runtime.read(ctx, ["workforceLeaves"], (tx) =>
          tx
            .all("workforceLeaves")
            .filter(
              (r) =>
                r.tenantId === ctx.tenantId &&
                ids.has(r.memberId) &&
                r.approved &&
                r.fromDate <= date &&
                date < r.untilDate,
            )
            .map((r) => ({ memberId: r.memberId, approved: true })),
        );
      }),
    getExceptions: (input, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const s = await scope(access, "workforce.exceptions", input, downstream);
        await runtime.assertAvailable("ATTENDANCE_LEAVE", ctx);
        const ids = await activeIds(runtime, ctx, s);
        return runtime.read(ctx, ["workforceExceptions"], (tx) =>
          tx
            .all("workforceExceptions")
            .filter(
              (r) =>
                r.tenantId === ctx.tenantId &&
                ids.has(r.memberId) &&
                r.approved &&
                within(ctx.now, r.from, r.until),
            ),
        );
      }),
  };
}
export function createTasksCalendar(
  runtime: SimulationRuntime,
  access: AccessControlService,
): TasksCalendarService {
  return {
    getTasks: (input, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const s = await scope(access, "workforce.tasks", input, downstream);
        await runtime.assertAvailable("TASKS_CALENDAR", ctx);
        const ids = await activeIds(runtime, ctx, s);
        return runtime.read(ctx, ["workforceTasks"], (tx) =>
          tx
            .all("workforceTasks")
            .filter(
              (r) =>
                r.tenantId === ctx.tenantId &&
                ids.has(r.memberId) &&
                r.dueDate === calendarDate(ctx.now) &&
                r.priority === "CRITICAL" &&
                !r.completed,
            ),
        );
      }),
  };
}
