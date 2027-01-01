import { externalKey } from "@/domain/workforce";
import type { CallContext } from "@/contracts/api";
import type {
  EntityView,
  MappingCandidate,
  SourceRecordQuery,
  SourceRecordView,
  StatusCounts,
} from "@/contracts/services";
import { inScope, type InstanceScope } from "@/domain/access";
import {
  concurrencyToken,
  effectiveMapping,
  isCompatible,
  isPending,
  operationalStatus,
} from "@/domain/mapping-rules";
import type { EntityMapping, SourceProvider } from "@/domain/models";
import type { StoreName } from "../storage/schema";
import type { ReadTx } from "../storage/transaction";
import { matches, matchesSearch } from "./paging";

export const REGISTRY_STORES: StoreName[] = [
  "entityTypes",
  "entities",
  "mappings",
  "sourceInstances",
  "sourceRecords",
];

export interface RegistryProjection {
  entities: Map<string, EntityView>;
  sources: Map<string, SourceRecordView>;
}

function group<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const result = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const bucket = result.get(k);
    if (bucket) bucket.push(row);
    else result.set(k, [row]);
  }
  return result;
}

/**
 * The single place where tenant and delegation scope are applied to registry data. Lists,
 * counts, searches and details are all built from its output, so none can leak past it.
 */
export function projectRegistry(
  tx: ReadTx,
  ctx: Pick<CallContext, "tenantId" | "now" | "demonstration">,
  scope: InstanceScope,
): RegistryProjection {
  const own = <T extends { tenantId: string }>(rows: T[]) =>
    rows.filter((r) => r.tenantId === ctx.tenantId);
  const outages = tx.get("simulation", "simulation")?.outages;
  const down = (provider: SourceProvider) =>
    (provider === "ESSL" || provider === "TEAM_MANAGEMENT") && outages?.[provider] === true;
  const types = tx.all("entityTypes");
  const typeById = new Map(types.map((t) => [t.id, t]));
  const instances = new Map(
    own(tx.all("sourceInstances"))
      .filter((i) => inScope(scope, i.id))
      .map((i) => [
        i.id,
        down(i.provider) ? { ...i, connectionStatus: "UNAVAILABLE" as const } : i,
      ]),
  );
  const workforce = ctx.demonstration?.workforce;
  const records = own(tx.all("sourceRecords")).filter((r) => {
    if (!instances.has(r.sourceInstanceId)) return false;
    if (!workforce) return true;
    if (r.sourceObjectType === "TEAM_MEMBER")
      return workforce.memberIds === null || workforce.memberIds.includes(r.sourceRecordId);
    return (
      r.sourceObjectType === "EMPLOYEE" &&
      (workforce.externalKeys === null ||
        workforce.externalKeys.includes(
          externalKey(r.sourceInstanceId, r.namespace, r.sourceRecordId),
        ))
    );
  });
  const recordIds = new Set(records.map((r) => r.id));
  const mappings = own(tx.all("mappings")).filter((m) => recordIds.has(m.sourceRecordId));
  const byEntity = group(mappings, (m) => m.canonicalEntityId);
  const bySource = group(mappings, (m) => m.sourceRecordId);

  const entities = new Map<string, EntityView>();
  for (const entity of own(tx.all("entities"))) {
    if (workforce) {
      const ref = entity.masterSourceReference;
      if (
        !ref ||
        ref.sourceObjectType !== "TEAM_MEMBER" ||
        (workforce.memberIds !== null && !workforce.memberIds.includes(ref.sourceRecordId))
      )
        continue;
    }
    const entityType = typeById.get(entity.entityTypeId);
    if (!entityType) continue;
    const linked = byEntity.get(entity.id) ?? [];
    const visible =
      scope === "ALL" ||
      inScope(scope, entity.originatingSource) ||
      linked.some((m) => effectiveMapping([m], ctx.now) || isPending(m));
    if (!visible) continue;
    const origin = entity.originatingSource ? instances.get(entity.originatingSource) : undefined;
    const master = entity.masterSourceReference;
    entities.set(entity.id, {
      entity,
      entityType,
      originatingSourceName: origin?.instanceName ?? null,
      masterReference:
        master && instances.has(master.sourceInstanceId) ? master.sourceRecordId : null,
      verifiedSourceLinks: linked.filter((m) => effectiveMapping([m], ctx.now)).length,
    });
  }

  const candidate = (mapping: EntityMapping): MappingCandidate[] => {
    const entity = entities.get(mapping.canonicalEntityId);
    return entity ? [{ mapping, entity }] : [];
  };
  const sources = new Map<string, SourceRecordView>();
  for (const record of records) {
    const instance = instances.get(record.sourceInstanceId);
    if (!instance) continue;
    const all = bySource.get(record.id) ?? [];
    const effective = effectiveMapping(all, ctx.now);
    const reviewed = all
      .filter((m) => m.verifiedAt !== null || m.mappingStatus === "REJECTED")
      .map((m) => m.updatedAt)
      .sort((a, b) => Date.parse(b) - Date.parse(a));
    sources.set(record.id, {
      record,
      instance,
      mappingStatus: operationalStatus(all, ctx.now),
      linked: (effective && candidate(effective)[0]) ?? null,
      pending: effective ? [] : all.filter(isPending).flatMap(candidate),
      history: all.filter((m) => m !== effective && !isPending(m)).flatMap(candidate),
      compatibleTypes: types
        .filter((t) => isCompatible(t, record.sourceObjectType))
        .map((t) => t.code),
      lastReviewedAt: reviewed[0] ?? null,
      concurrencyToken: concurrencyToken(all),
      nativeMasterEntityId:
        instance.sourceType === "NATIVE_APPLICATION"
          ? (own(tx.all("entities")).find((entity) => {
              const ref = entity.masterSourceReference;
              return (
                ref?.sourceInstanceId === instance.id &&
                ref.sourceObjectType === record.sourceObjectType &&
                ref.sourceRecordId === record.sourceRecordId &&
                record.namespace === instance.companyOrNamespace
              );
            })?.id ?? null)
          : null,
    });
  }
  return { entities, sources };
}

export function filterSources(
  all: Iterable<SourceRecordView>,
  query: SourceRecordQuery,
): SourceRecordView[] {
  return [...all].filter(
    (v) =>
      matches(query.application, v.instance.applicationName) &&
      matches(query.instanceId, v.instance.id) &&
      matches(query.namespace, v.record.namespace) &&
      matches(query.sourceStatus, v.record.sourceStatus) &&
      matches(query.connection, v.instance.connectionStatus) &&
      matches(query.sourceType, v.instance.sourceType) &&
      (!query.entityType ||
        query.entityType === "ALL" ||
        v.compatibleTypes.includes(query.entityType)) &&
      matchesSearch(query.search, [
        v.record.sourceRecordId,
        v.record.sourceDisplayName,
        v.linked?.entity.entity.displayName ?? null,
        v.linked?.entity.entity.displayId ?? null,
        ...v.pending.flatMap((p) => [p.entity.entity.displayName, p.entity.entity.displayId]),
      ]),
  );
}

export function countStatuses(views: SourceRecordView[]): StatusCounts {
  const counts: StatusCounts = {
    ALL: views.length,
    UNMAPPED: 0,
    SUGGESTED: 0,
    CONFLICT: 0,
    VERIFIED: 0,
  };
  for (const v of views) counts[v.mappingStatus] += 1;
  return counts;
}

export const SOURCE_SORTERS = {
  sourceRecordId: (v: SourceRecordView) => v.record.sourceRecordId,
  sourceDisplayName: (v: SourceRecordView) => v.record.sourceDisplayName,
  application: (v: SourceRecordView) => v.instance.applicationName,
  instance: (v: SourceRecordView) => v.instance.instanceName,
  mappingStatus: (v: SourceRecordView) => v.mappingStatus,
  sourceStatus: (v: SourceRecordView) => v.record.sourceStatus,
  lastSyncedAt: (v: SourceRecordView) => Date.parse(v.record.lastSyncedAt),
  lastReviewedAt: (v: SourceRecordView) => (v.lastReviewedAt ? Date.parse(v.lastReviewedAt) : 0),
};
