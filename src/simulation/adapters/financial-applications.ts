import { ApiError, type CallContext, type RequestOptions } from "@/contracts/api";
import type {
  DealsService,
  NativeQuery,
  ShopTalkService,
  TallyConnectorService,
} from "@/contracts/financial";
import type { AccessControlService, BusinessContactsService } from "@/contracts/services";
import { inScope, type Permission } from "@/domain/access";
import {
  eligibleInvoice,
  type BusinessScope,
  type OrganisationContext,
  type Receivable,
} from "@/domain/financial";
import type { SimulationRuntime } from "../runtime";
import { authorise } from "./access-control";
export async function financialScope(
  runtime: SimulationRuntime,
  access: AccessControlService,
  ctx: CallContext,
  downstream: RequestOptions,
  permission: Permission,
): Promise<BusinessScope> {
  await authorise(access, permission, downstream);
  if (!ctx.demonstration)
    throw new ApiError("ACCESS_DENIED", "A controlled synthetic business context is required.");
  const company = await runtime.read(ctx, ["sourceInstances"], (tx) =>
    tx.all("sourceInstances").find((i) => i.tenantId === ctx.tenantId && i.provider === "TALLY"),
  );
  if (!company) throw new ApiError("NOT_FOUND", "No Tally company in this context.");
  return (
    await access.getBusinessScope(
      { companyId: company.companyOrNamespace, sourceInstanceId: company.id },
      downstream,
    )
  ).data;
}
function permittedIds(ids: string[], scope: BusinessScope) {
  return new Set(
    ids.filter((id) => scope.organisationIds === null || scope.organisationIds.includes(id)),
  );
}
export function createTally(
  runtime: SimulationRuntime,
  access: AccessControlService,
): TallyConnectorService {
  const read = async (records: import("@/domain/models").SourceRecord[], options: RequestOptions) =>
    runtime.call(options, async (ctx, downstream) => {
      const scope = await authorise(access, "source.view", downstream);
      if (records.some((r) => !inScope(scope, r.sourceInstanceId)))
        throw new ApiError(
          "ACCESS_DENIED",
          "The Tally instance is outside your permitted source scope.",
        );
      await runtime.assertAvailable("TALLY", ctx);
      return runtime.read(ctx, ["tallyLedgers", "sourceInstances", "sourceRecords"], (tx) => {
        const result = new Map<string, import("@/contracts/services").NativeDetails>();
        for (const record of records) {
          const stored = tx.get("sourceRecords", record.id);
          const instance = tx.get("sourceInstances", record.sourceInstanceId);
          const ledger = tx
            .all("tallyLedgers")
            .find(
              (l) =>
                l.tenantId === ctx.tenantId &&
                l.sourceRecordId === record.id &&
                l.sourceInstanceId === record.sourceInstanceId &&
                l.companyId === record.namespace &&
                l.ledgerId === record.sourceRecordId,
            );
          if (
            !ledger ||
            !stored ||
            !instance ||
            instance.provider !== "TALLY" ||
            instance.tenantId !== ctx.tenantId ||
            record.tenantId !== ctx.tenantId ||
            record.sourceObjectType !== "CUSTOMER_LEDGER" ||
            stored.sourceInstanceId !== record.sourceInstanceId ||
            stored.namespace !== record.namespace ||
            stored.sourceRecordId !== record.sourceRecordId ||
            stored.sourceObjectType !== record.sourceObjectType ||
            instance.companyOrNamespace !== record.namespace
          )
            throw new ApiError("VALIDATION_FAILED", "Invalid complete Tally ledger identity.");
          result.set(record.id, {
            owningApplication: "Tally",
            nativeId: ledger.ledgerId,
            name: ledger.name,
            attributes: { gstin: ledger.gstin ?? "", email: ledger.email, mobile: ledger.mobile },
            details: [
              { label: "Company", value: ledger.companyId },
              { label: "Classification", value: ledger.classification },
            ],
          });
        }
        return result;
      });
    });
  return {
    provider: "TALLY",
    getCompanies: (options) =>
      runtime.call(options, async (ctx, downstream) => {
        await authorise(access, "playground.view", downstream);
        return runtime.read(ctx, ["sourceInstances", "tenants"], (tx) =>
          tx
            .all("sourceInstances")
            .filter(
              (i) =>
                i.provider === "TALLY" && ["tenant-sunrise", "tenant-coastal"].includes(i.tenantId),
            )
            .map((i) => ({
              tenantId: i.tenantId,
              tenantName: tx.get("tenants", i.tenantId)?.name ?? "Synthetic tenant",
              companyId: i.companyOrNamespace,
              companyName: tx.get("tenants", i.tenantId)?.name ?? "Synthetic company",
              sourceInstanceId: i.id,
            })),
        );
      }),
    readLiveMany: read,
    readLive: async (record, options) => {
      const reply = await read([record], options);
      const value = reply.data.get(record.id);
      if (!value) throw new ApiError("NOT_FOUND", "Unknown ledger.");
      return { ...reply, data: value };
    },
    getReceivables: (input, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await financialScope(runtime, access, ctx, downstream, "finance.view");
        await runtime.assertAvailable("TALLY", ctx);
        return runtime.read(
          ctx,
          ["tallyLedgers", "invoices", "sourceInstances"],
          (tx): Receivable[] => {
            const instance = tx
              .all("sourceInstances")
              .find(
                (i) =>
                  i.tenantId === ctx.tenantId &&
                  i.provider === "TALLY" &&
                  i.companyOrNamespace === input.companyId,
              );
            if (!instance) throw new ApiError("NOT_FOUND", "Unknown accounting company.");
            const invoices = tx
              .all("invoices")
              .filter((i) => i.tenantId === ctx.tenantId && i.companyId === input.companyId);
            return tx
              .all("tallyLedgers")
              .filter(
                (l) =>
                  l.tenantId === ctx.tenantId &&
                  l.sourceInstanceId === instance.id &&
                  l.companyId === input.companyId &&
                  l.active &&
                  (scope.ledgerIds === null || scope.ledgerIds.includes(l.ledgerId)),
              )
              .flatMap((ledger) => {
                const eligible = invoices
                  .filter((i) => i.ledgerId === ledger.ledgerId)
                  .flatMap((i) => {
                    const value = eligibleInvoice(i, input.asOf);
                    return value ? [value] : [];
                  });
                return eligible.length
                  ? [
                      {
                        ledger,
                        invoices: eligible,
                        outstandingMinor: eligible.reduce((s, i) => s + i.outstandingMinor, 0),
                        oldestDaysOverdue: Math.max(...eligible.map((i) => i.daysOverdue)),
                      },
                    ]
                  : [];
              });
          },
        );
      }),
  };
}
export function createFinancialContacts(
  runtime: SimulationRuntime,
  access: AccessControlService,
): BusinessContactsService["getOrganisationContexts"] {
  return (input, options) =>
    runtime.call(options, async (ctx, downstream) => {
      const scope = await financialScope(runtime, access, ctx, downstream, "finance.contacts");
      const ids = permittedIds(input.organisationIds, scope);
      return runtime.read(ctx, ["businessContacts", "contactRelationships", "users"], (tx) => {
        const accountant = tx.get("users", ctx.userId)?.role === "ACCOUNTANT";
        const own = tx
          .all("businessContacts")
          .filter((c) => c.tenantId === ctx.tenantId && c.status === "ACTIVE");
        const relationships = tx
          .all("contactRelationships")
          .filter(
            (r) =>
              r.tenantId === ctx.tenantId &&
              ids.has(r.organisationId) &&
              (!accountant || r.accounting),
          );
        const records: OrganisationContext[] = own
          .filter((c) => c.kind === "ORGANISATION" && ids.has(c.contactCode))
          .map((organisation) => ({
            organisation,
            contacts: relationships
              .filter((r) => r.organisationId === organisation.contactCode)
              .flatMap((r) => {
                const person = own.find((c) => c.kind === "PERSON" && c.contactCode === r.personId);
                return person ? [{ person, role: r.role }] : [];
              }),
          }));
        return { records, completeness: accountant ? ("LIMITED" as const) : ("COMPLETE" as const) };
      });
    });
}
export function createDeals(
  runtime: SimulationRuntime,
  access: AccessControlService,
): DealsService {
  return {
    getOpenDeals: (input, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await financialScope(runtime, access, ctx, downstream, "finance.deals");
        await runtime.assertAvailable("DEALS", ctx);
        const ids = permittedIds(input.organisationIds, scope);
        return runtime.read(ctx, ["deals"], (tx) => ({
          completeness: scope.team === null ? ("COMPLETE" as const) : ("LIMITED" as const),
          records: tx
            .all("deals")
            .filter(
              (d) =>
                d.tenantId === ctx.tenantId &&
                ids.has(d.organisationId) &&
                (scope.team === null || d.team === scope.team) &&
                Date.parse(d.openedAt) <= Date.parse(input.asOf) &&
                (d.closedAt !== null
                  ? Date.parse(input.asOf) < Date.parse(d.closedAt)
                  : d.status === "OPEN"),
            ),
        }));
      }),
  };
}
export function createShopTalk(
  runtime: SimulationRuntime,
  access: AccessControlService,
): ShopTalkService {
  return {
    getInteractions: (input: NativeQuery, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await financialScope(
          runtime,
          access,
          ctx,
          downstream,
          "finance.interactions",
        );
        await runtime.assertAvailable("SHOPTALK", ctx);
        const ids = permittedIds(input.organisationIds, scope);
        return runtime.read(ctx, ["interactions"], (tx) => ({
          completeness: scope.team === null ? ("COMPLETE" as const) : ("LIMITED" as const),
          records: tx
            .all("interactions")
            .filter(
              (i) =>
                i.tenantId === ctx.tenantId &&
                ids.has(i.organisationId) &&
                i.visibility === "BUSINESS" &&
                (scope.team === null || i.team === scope.team) &&
                Date.parse(i.at) <= Date.parse(input.asOf),
            )
            .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
        }));
      }),
  };
}
