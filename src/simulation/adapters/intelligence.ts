import { ApiError, type ApiResponse, type RequestOptions } from "@/contracts/api";
import type { SimulatedIntelligenceService } from "@/contracts/financial";
import type {
  AccessControlService,
  BusinessContactsService,
  EntityRegistryService,
} from "@/contracts/services";
import type { DealsService, ShopTalkService, TallyConnectorService } from "@/contracts/financial";
import {
  FINANCIAL_QUESTIONS,
  type Enrichment,
  type ExecutionStep,
  type InformationState,
  type IntelligenceResult,
  type IntelligenceRow,
  type ScopedInformation,
} from "@/domain/financial";
import { toMillis } from "@/domain/time";
import type { SimulationRuntime } from "../runtime";
import { authorise } from "./access-control";
interface Applications {
  accessControl: AccessControlService;
  tally: TallyConnectorService;
  entityRegistry: EntityRegistryService;
  businessContacts: BusinessContactsService;
  deals: DealsService;
  shopTalk: ShopTalkService;
}
const empty = <T>(state: InformationState): Enrichment<T> => ({ state, value: null });
export function createIntelligence(
  runtime: SimulationRuntime,
  apps: Applications,
): SimulatedIntelligenceService {
  return {
    getScenarios: (options) =>
      runtime.call(options, async (_ctx, downstream) => {
        await authorise(apps.accessControl, "playground.view", downstream);
        return (await apps.tally.getCompanies(downstream)).data;
      }),
    run: (input, options) =>
      runtime.call(options, async (actor, outer) => {
        await authorise(apps.accessControl, "playground.view", outer);
        const question = FINANCIAL_QUESTIONS.find((q) => q.id === input.questionId);
        if (
          !question ||
          !["BUSINESS_OWNER", "ACCOUNTANT", "SALES_MANAGER"].includes(input.persona) ||
          !["NORMAL", "TALLY", "DEALS", "SHOPTALK", "ENTITY_REGISTRY", "ACCESS_CONTROL"].includes(
            input.condition,
          ) ||
          !["ENRICHED", "ACCOUNTING_ONLY"].includes(input.mode)
        )
          throw new ApiError(
            "VALIDATION_FAILED",
            "Choose a supported financial question and execution context.",
          );
        try {
          toMillis(input.asOf);
        } catch {
          throw new ApiError(
            "VALIDATION_FAILED",
            "The as-of instant must carry a timezone offset.",
          );
        }
        const scenarios = (await apps.tally.getCompanies(outer)).data;
        if (
          !scenarios.some((s) => s.tenantId === input.tenantId && s.companyId === input.companyId)
        )
          throw new ApiError(
            "ACCESS_DENIED",
            "The company is outside the synthetic demonstration context.",
          );
        const downstream = await runtime.demonstration(
          actor,
          input.tenantId,
          input.persona,
          input.asOf,
          input.condition,
        );
        const trace: ExecutionStep[] = [];
        const qualifications: string[] = [];
        async function execute<T>(
          service: string,
          operation: string,
          sourceCount: number,
          request: ExecutionStep["request"],
          fn: () => Promise<ApiResponse<T>>,
          count: (data: T) => number,
        ): Promise<Enrichment<T>> {
          const start = performance.now();
          try {
            const response = await fn();
            trace.push({
              service,
              operation,
              status: "SUCCESS",
              sourceCount,
              resultCount: count(response.data),
              durationMs: Math.round(performance.now() - start),
              correlationId: response.correlationId,
              request,
              summary: "Authorised operation completed.",
            });
            return { state: "AVAILABLE", value: response.data };
          } catch (error) {
            if (
              !(error instanceof ApiError) ||
              ![
                "ACCESS_DENIED",
                "ACCESS_CONTROL_UNAVAILABLE",
                "SOURCE_UNAVAILABLE",
                "NOT_FOUND",
              ].includes(error.code)
            )
              throw error;
            const state = error.code === "ACCESS_DENIED" ? "RESTRICTED" : "UNAVAILABLE";
            const explanation =
              state === "RESTRICTED"
                ? "Capability restricted for this business persona; protected data was not retrieved."
                : "Service unavailable or reference no longer accessible; no substitute data was used.";
            trace.push({
              service,
              operation,
              status: state,
              sourceCount,
              resultCount: 0,
              durationMs: Math.round(performance.now() - start),
              correlationId: actor.correlationId,
              request,
              summary: explanation,
            });
            qualifications.push(`${service}: ${explanation}`);
            return empty(state);
          }
        }
        const authorised = await execute(
          "Access Control",
          "Evaluate accounting permissions",
          0,
          { persona: input.persona },
          () => apps.accessControl.evaluate({ permission: "finance.view" }, downstream),
          (a) => (a.allowed ? 1 : 0),
        );
        const unavailable = (): IntelligenceResult => ({
          input,
          status: "UNAVAILABLE",
          summary: "Financial answer unavailable. No outstanding balance is reported.",
          totalOutstandingMinor: null,
          questionOutstandingMinor: null,
          rows: [],
          sourceLedgerCount: 0,
          resolvedOrganisationCount: 0,
          unresolvedSourceCount: 0,
          unassessedCount: 0,
          qualifications,
          trace,
          correlationId: actor.correlationId,
          freshness: null,
        });
        if (!authorised.value?.allowed) return unavailable();
        const accounting = await execute(
          "Tally",
          "Retrieve eligible outstanding invoices",
          0,
          { company: input.companyId, asOf: input.asOf },
          () =>
            apps.tally.getReceivables({ companyId: input.companyId, asOf: input.asOf }, downstream),
          (rows) => rows.length,
        );
        if (!accounting.value) return unavailable();
        const total = accounting.value.reduce((s, r) => s + r.outstandingMinor, 0);
        const byLedger = new Map<
          string,
          {
            id: string | null;
            displayId: string | null;
            organisationId: string | null;
            name: string | null;
            status: string;
          }
        >();
        const groups = new Map<string, typeof accounting.value>();
        if (input.mode === "ENRICHED" && accounting.value.length) {
          const batches = new Map<string, typeof accounting.value>();
          for (const row of accounting.value) {
            const key = `${row.ledger.sourceInstanceId}/${row.ledger.companyId}`;
            const bucket = batches.get(key) ?? [];
            bucket.push(row);
            batches.set(key, bucket);
          }
          for (const batch of batches.values()) {
            const ledger = batch[0]?.ledger;
            if (!ledger) continue;
            const resolved = await execute(
              "Entity Registry",
              "Resolve customer ledger identities",
              batch.length,
              {
                instance: ledger.sourceInstanceId,
                namespace: ledger.companyId,
                objectType: "CUSTOMER_LEDGER",
                ledgerIds: batch.map((r) => r.ledger.ledgerId),
                asOf: input.asOf,
              },
              () =>
                apps.entityRegistry.resolve(
                  {
                    sourceInstanceId: ledger.sourceInstanceId,
                    namespace: ledger.companyId,
                    sourceObjectType: "CUSTOMER_LEDGER",
                    sourceRecordIds: batch.map((r) => r.ledger.ledgerId),
                    asOf: input.asOf,
                  },
                  downstream,
                ),
              (r) => r.results.filter((v) => v.resolutionStatus === "RESOLVED").length,
            );
            const entities = new Map<
              string,
              Awaited<ReturnType<EntityRegistryService["getEntity"]>>["data"]
            >();
            for (const id of new Set(
              resolved.value?.results.flatMap((r) =>
                r.entityInternalId ? [r.entityInternalId] : [],
              ) ?? [],
            )) {
              const entity = await execute(
                "Entity Registry",
                "Retrieve native organisation reference",
                1,
                { entityInternalId: id },
                () => apps.entityRegistry.getEntity(id, downstream),
                () => 1,
              );
              if (entity.value) entities.set(id, entity.value);
            }
            for (const item of batch) {
              const result = resolved.value?.results.find(
                (r) => r.sourceRecordId === item.ledger.ledgerId,
              );
              const entity = result?.entityInternalId
                ? entities.get(result.entityInternalId)
                : undefined;
              const master = entity?.entity.masterSourceReference;
              byLedger.set(item.ledger.id, {
                id: entity ? (result?.entityInternalId ?? null) : null,
                displayId: entity ? (result?.entityId ?? null) : null,
                organisationId:
                  entity?.entityType.code === "ORGANISATION" &&
                  master?.sourceObjectType === "BUSINESS_ORGANISATION"
                    ? master.sourceRecordId
                    : null,
                name: entity?.entity.displayName ?? null,
                status:
                  resolved.state !== "AVAILABLE"
                    ? "Source unavailable"
                    : result?.resolutionStatus === "RESTRICTED" ||
                        (result?.entityInternalId && !entity)
                      ? "Identity restricted or unavailable"
                      : result?.resolutionStatus === "RESOLVED"
                        ? "Verified"
                        : result?.mappingStatus === "SUGGESTED"
                          ? "Suggested · Identity unresolved"
                          : result?.mappingStatus === "CONFLICT"
                            ? "Conflict · Identity unresolved"
                            : "Identity unresolved",
              });
            }
          }
        }
        for (const record of accounting.value) {
          const resolved = byLedger.get(record.ledger.id);
          const key = resolved?.id ? `entity:${resolved.id}` : `ledger:${record.ledger.id}`;
          const bucket = groups.get(key) ?? [];
          bucket.push(record);
          groups.set(key, bucket);
        }
        const organisationIds = [
          ...new Set(
            [...byLedger.values()].flatMap((r) => (r.organisationId ? [r.organisationId] : [])),
          ),
        ];
        async function native<T>(
          required: boolean,
          service: string,
          operation: string,
          fn: (
            ids: string[],
            options: RequestOptions,
          ) => Promise<ApiResponse<ScopedInformation<T>>>,
        ): Promise<Enrichment<T[]>> {
          if (!required || input.mode === "ACCOUNTING_ONLY") return empty("NOT_REQUIRED");
          if (!organisationIds.length) return empty("UNRESOLVED");
          const response = await execute(
            service,
            operation,
            organisationIds.length,
            { organisationIds, asOf: input.asOf },
            () => fn(organisationIds, downstream),
            (r) => r.records.length,
          );
          if (!response.value) return empty(response.state);
          if (response.value.completeness === "LIMITED")
            qualifications.push(
              `${service}: Limited visible information within your permitted scope; absence does not establish organisation-wide absence.`,
            );
          return {
            state: "AVAILABLE",
            value: response.value.records,
            completeness: response.value.completeness,
          };
        }
        const contacts = await native(
          question.contacts,
          "Business Contacts",
          "Retrieve organisation and contact context",
          (ids, opts) =>
            apps.businessContacts.getOrganisationContexts(
              { organisationIds: ids, asOf: input.asOf },
              opts,
            ),
        );
        const deals = await native(
          question.deals,
          "Deals",
          "Retrieve authorised open opportunities",
          (ids, opts) => apps.deals.getOpenDeals({ organisationIds: ids, asOf: input.asOf }, opts),
        );
        const interactions = await native(
          question.interactions,
          "ShopTalk",
          "Retrieve permitted interactions",
          (ids, opts) =>
            apps.shopTalk.getInteractions({ organisationIds: ids, asOf: input.asOf }, opts),
        );
        let unassessedCount = 0;
        const rows: IntelligenceRow[] = [];
        for (const [key, records] of groups) {
          const first = records[0];
          if (!first) continue;
          const resolved = byLedger.get(first.ledger.id);
          const orgId = resolved?.organisationId ?? null;
          const nativeState =
            resolved?.status === "Identity restricted or unavailable"
              ? "RESTRICTED"
              : resolved?.id
                ? "NO_NATIVE_REFERENCE"
                : "UNRESOLVED";
          const forOrg = <T>(
            information: Enrichment<T[]>,
            filter: (value: T) => boolean,
          ): Enrichment<T[]> =>
            information.state === "NOT_REQUIRED"
              ? empty("NOT_REQUIRED")
              : !orgId
                ? empty(nativeState)
                : information.value
                  ? {
                      state: "AVAILABLE",
                      value: information.value.filter(filter),
                      ...(information.completeness
                        ? { completeness: information.completeness }
                        : {}),
                    }
                  : empty(information.state);
          const contactRows = forOrg(contacts, (r) => r.organisation.contactCode === orgId);
          const row: IntelligenceRow = {
            key,
            name: resolved?.name ?? first.ledger.name,
            entityInternalId: resolved?.id ?? null,
            entityDisplayId: resolved?.displayId ?? null,
            organisationId: orgId,
            identityStatus:
              input.mode === "ACCOUNTING_ONLY"
                ? "Accounting only"
                : (resolved?.status ?? "Identity unresolved"),
            ledgers: records.map((r) => r.ledger),
            invoices: records.flatMap((r) => r.invoices),
            outstandingMinor: records.reduce((s, r) => s + r.outstandingMinor, 0),
            oldestDaysOverdue: Math.max(...records.map((r) => r.oldestDaysOverdue)),
            contacts: {
              state: contactRows.state,
              value: contactRows.value?.[0] ?? null,
              ...(contactRows.completeness ? { completeness: contactRows.completeness } : {}),
            },
            deals: forOrg(deals, (d) => d.organisationId === orgId),
            interactions: forOrg(interactions, (i) => i.organisationId === orgId),
            assessment: "MATCH",
          };
          if (input.questionId === "FI-03")
            row.assessment =
              row.deals.state !== "AVAILABLE"
                ? "UNASSESSED"
                : row.deals.value?.length
                  ? "MATCH"
                  : row.deals.completeness === "LIMITED"
                    ? "UNASSESSED"
                    : "NOT_MATCHED";
          if (input.questionId === "FI-04") {
            const latest = row.interactions.value?.[0];
            row.assessment =
              row.interactions.state !== "AVAILABLE"
                ? "UNASSESSED"
                : latest && toMillis(latest.at) >= toMillis(input.asOf) - 30 * 86_400_000
                  ? "NOT_MATCHED"
                  : row.interactions.completeness === "LIMITED"
                    ? "UNASSESSED"
                    : "MATCH";
            if (row.interactions.state === "AVAILABLE" && row.assessment === "UNASSESSED")
              qualifications.push(
                "Recent contact cannot be established from the interaction history available within your scope.",
              );
          }
          if (row.assessment === "UNASSESSED") unassessedCount++;
          if (row.assessment !== "NOT_MATCHED") rows.push(row);
        }
        const unresolved = accounting.value.filter((r) => !byLedger.get(r.ledger.id)?.id).length;
        if (input.mode === "ENRICHED" && unresolved)
          qualifications.push(
            `${unresolved} source ledger(s) have unresolved identity; native information is not inferred.`,
          );
        if (unassessedCount)
          qualifications.push(
            `${unassessedCount} customer or ledger group(s) are unassessed; missing or restricted evidence cannot establish the answer.`,
          );
        if (input.mode === "ACCOUNTING_ONLY" && input.questionId !== "FI-01")
          qualifications.push(
            "Accounting Only does not assess native enrichment or customer-contact/deal questions.",
          );
        trace.push({
          service: "Simulated AI Studio Runtime",
          operation: "Compose authorised response",
          status: "SUCCESS",
          sourceCount: accounting.value.length,
          resultCount: rows.length,
          durationMs: 0,
          correlationId: actor.correlationId,
          request: { question: question.id, version: question.version, mode: input.mode },
          summary:
            "Financial balances aggregated before native enrichment; no names used as join keys.",
        });
        return {
          input,
          status: qualifications.length ? "PARTIAL" : "COMPLETE",
          summary:
            input.mode === "ACCOUNTING_ONLY"
              ? "Authorised source-ledger receivables. No registry or native enrichment lookups were performed."
              : "Authorised receivables consolidated only by verified registry identity. Unresolved ledgers remain financially visible.",
          totalOutstandingMinor: total,
          questionOutstandingMinor: rows
            .filter((r) => r.assessment === "MATCH")
            .reduce((s, r) => s + r.outstandingMinor, 0),
          rows,
          sourceLedgerCount: accounting.value.length,
          resolvedOrganisationCount: organisationIds.length,
          unresolvedSourceCount: input.mode === "ACCOUNTING_ONLY" ? 0 : unresolved,
          unassessedCount,
          qualifications,
          trace,
          correlationId: actor.correlationId,
          freshness: accounting.value.map((r) => r.ledger.lastSyncedAt).sort()[0] ?? null,
        };
      }),
  };
}
