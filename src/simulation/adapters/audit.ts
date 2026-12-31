import { ApiError, type CallContext } from "@/contracts/api";
import type { AccessControlService, AuditService, EntityView } from "@/contracts/services";
import { inScope, type InstanceScope } from "@/domain/access";
import type {
  CanonicalEntity,
  EntityMapping,
  MappingEvent,
  MappingEventType,
  MappingSnapshot,
  SourceInstance,
  SourceRecord,
} from "@/domain/models";
import { toMillis } from "@/domain/time";
import type { SimulationRuntime } from "../runtime";
import type { ReadTx, WriteTx } from "../storage/transaction";
import { authorise } from "./access-control";
import { matches, matchesSearch, paginate } from "./paging";

export const snapshotOf = (
  mapping: EntityMapping,
  entity: Pick<CanonicalEntity, "displayId" | "displayName">,
): MappingSnapshot => ({
  mappingId: mapping.id,
  status: mapping.mappingStatus,
  entityDisplayId: entity.displayId,
  entityName: entity.displayName,
  effectiveFrom: mapping.effectiveFrom,
  effectiveUntil: mapping.effectiveUntil,
  revision: mapping.revision,
  evidence: mapping.matchingEvidence,
});

export interface EventInput {
  eventType: MappingEventType;
  mappingId: string | null;
  previousValue: MappingSnapshot | null;
  newValue: MappingSnapshot | null;
  reason: string | null;
  entity: CanonicalEntity;
  source: { record: SourceRecord; instance: SourceInstance } | null;
}

/** Appends inside the caller's transaction, so history can never drift from the change (BR-18). */
export function appendEvent(tx: WriteTx, ctx: CallContext, input: EventInput): void {
  const { entity, source, ...rest } = input;
  const sequence = tx.all("mappingEvents").reduce((max, e) => Math.max(max, e.sequence), 0) + 1;
  tx.add("mappingEvents", {
    ...rest,
    eventId: `evt-${crypto.randomUUID()}`,
    sequence,
    tenantId: ctx.tenantId,
    performedBy: tx.get("users", ctx.userId)?.name ?? ctx.userId,
    performedAt: ctx.now,
    correlationId: ctx.correlationId,
    sourceInstanceId: source?.instance.id ?? entity.originatingSource,
    sourceApplication: source?.instance.applicationName ?? null,
    sourceRecordKey: source?.record.id ?? null,
    sourceRecordId: source?.record.sourceRecordId ?? null,
    sourceDisplayName: source?.record.sourceDisplayName ?? null,
    entityId: entity.id,
    entityDisplayId: entity.displayId,
    entityName: entity.displayName,
  });
}

/** Newest first. Sequence breaks ties because the simulation clock does not tick. */
export const visibleEvents = (
  tx: ReadTx,
  ctx: CallContext,
  scope: InstanceScope,
  /** Entities the actor may see; needed when delegation scope hides some of them. */
  entities?: Map<string, EntityView>,
): MappingEvent[] =>
  tx
    .all("mappingEvents")
    .filter(
      (e) =>
        e.tenantId === ctx.tenantId &&
        inScope(scope, e.sourceInstanceId) &&
        (!entities || e.entityId === null || entities.has(e.entityId) || scope === "ALL"),
    )
    .sort((a, b) => b.sequence - a.sequence);

export function createAudit(
  runtime: SimulationRuntime,
  access: AccessControlService,
): AuditService {
  return {
    listHistory: (query, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await authorise(access, "history.view", downstream);
        return runtime.read(ctx, ["mappingEvents"], (tx) => {
          const all = visibleEvents(tx, ctx, scope);
          const from = query.from ? toMillis(query.from) : -Infinity;
          const until = query.until ? toMillis(query.until) : Infinity;
          const rows = all.filter((e) => {
            const at = toMillis(e.performedAt);
            return (
              at >= from &&
              at < until &&
              matches(query.eventType, e.eventType) &&
              matches(query.application, e.sourceApplication ?? "") &&
              matches(query.performedBy, e.performedBy) &&
              matches(query.entityId, e.entityId ?? "") &&
              matchesSearch(query.search, [
                e.entityDisplayId,
                e.entityName,
                e.sourceRecordId,
                e.sourceDisplayName,
                e.reason,
              ])
            );
          });
          return {
            ...paginate(rows, query, {
              performedAt: (e) => e.sequence,
              eventType: (e) => e.eventType,
              performedBy: (e) => e.performedBy,
            }),
            performers: [...new Set(all.map((e) => e.performedBy))].sort(),
          };
        });
      }),
    getEvent: (eventId, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await authorise(access, "history.view", downstream);
        return runtime.read(ctx, ["mappingEvents"], (tx) => {
          const found = visibleEvents(tx, ctx, scope).find((e) => e.eventId === eventId);
          if (!found) throw new ApiError("NOT_FOUND", "No such history event in this tenant.");
          return found;
        });
      }),
  };
}
