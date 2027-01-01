import { externalKey, reportingDayStart } from "@/domain/workforce";
import { ApiError, type CallContext } from "@/contracts/api";
import type {
  AccessControlService,
  DashboardSummary,
  EntityRegistryService,
  ResolveResult,
  SourceRecordView,
} from "@/contracts/services";
import { inScope } from "@/domain/access";
import {
  effectiveMapping,
  isPending,
  operationalStatus,
  wasVerified,
} from "@/domain/mapping-rules";
import type { CanonicalEntity } from "@/domain/models";
import { toMillis } from "@/domain/time";
import type { SimulationRuntime } from "../runtime";
import { authorise, denyGeneralDelegatedRead } from "./access-control";
import { appendEvent, visibleEvents } from "./audit";
import type { ProviderMap } from "./connector-registry";
import { matches, matchesSearch, paginate } from "./paging";
import { countStatuses, projectRegistry, REGISTRY_STORES } from "./projections";

/** Delegated business identity scope is independent of source-ledger access. */
function permittedIdentity(ctx: CallContext, entity: CanonicalEntity): boolean {
  const workforce = ctx.demonstration?.workforce;
  if (workforce) {
    const ref = entity.masterSourceReference;
    return (
      !!ref &&
      ref.sourceObjectType === "TEAM_MEMBER" &&
      (workforce.memberIds === null || workforce.memberIds.includes(ref.sourceRecordId))
    );
  }
  const ids = ctx.demonstration?.organisationIds;
  if (ids === undefined || ids === null) return true;
  const ref = entity.masterSourceReference;
  return (
    !!ref && ref.sourceObjectType === "BUSINESS_ORGANISATION" && ids.includes(ref.sourceRecordId)
  );
}

function coverage(views: SourceRecordView[]) {
  const eligible = views.filter(
    (v) => v.record.sourceStatus === "ACTIVE" && v.compatibleTypes.length > 0,
  );
  const verified = eligible.filter((v) => v.mappingStatus === "VERIFIED").length;
  return {
    eligibleActive: eligible.length,
    verifiedActive: verified,
    coveragePercent:
      eligible.length === 0 ? null : Math.round((verified / eligible.length) * 1000) / 10,
  };
}

export function createEntityRegistry(
  runtime: SimulationRuntime,
  access: AccessControlService,
  providers: ProviderMap,
): EntityRegistryService {
  return {
    listEntityTypes: (options) =>
      runtime.call(options, async (ctx, downstream) => {
        await authorise(access, "entityType.view", downstream);
        denyGeneralDelegatedRead(ctx);
        return runtime.read(ctx, ["entityTypes"], (tx) => tx.all("entityTypes"));
      }),

    listEntities: (query, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await authorise(access, "entity.view", downstream);
        await runtime.assertAvailable("ENTITY_REGISTRY", ctx);
        return runtime.read(ctx, REGISTRY_STORES, (tx) => {
          const { entities } = projectRegistry(tx, ctx, scope);
          const applications = new Map(
            tx.all("sourceInstances").map((i) => [i.id, i.applicationName]),
          );
          const rows = [...entities.values()].filter(
            (v) =>
              permittedIdentity(ctx, v.entity) &&
              matches(query.entityType, v.entityType.code) &&
              matches(query.status, v.entity.status) &&
              matches(query.verification, v.entity.verificationStatus) &&
              matches(
                query.application,
                applications.get(v.entity.originatingSource ?? "") ?? "",
              ) &&
              matchesSearch(query.search, [
                v.entity.displayId,
                v.entity.displayName,
                v.masterReference,
              ]),
          );
          return paginate(rows, query, {
            displayId: (v) => v.entity.displayId,
            displayName: (v) => v.entity.displayName,
            entityType: (v) => v.entityType.displayName,
            origin: (v) => v.originatingSourceName,
            master: (v) => v.masterReference,
            links: (v) => v.verifiedSourceLinks,
            verification: (v) => v.entity.verificationStatus,
            updatedAt: (v) => toMillis(v.entity.updatedAt),
          });
        });
      }),

    getEntity: (id, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await authorise(access, "entity.view", downstream);
        await runtime.assertAvailable("ENTITY_REGISTRY", ctx);
        const found = await runtime.read(ctx, REGISTRY_STORES, (tx) =>
          projectRegistry(tx, ctx, scope).entities.get(id),
        );
        if (!found) throw new ApiError("NOT_FOUND", "No such entity in this tenant.");
        if (!permittedIdentity(ctx, found.entity))
          throw new ApiError(
            "ACCESS_DENIED",
            "Native organisation context is outside the assigned business scope.",
          );
        return found;
      }),

    getEntityMappings: (id, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await authorise(access, "mapping.view", downstream);
        denyGeneralDelegatedRead(ctx);
        await runtime.assertAvailable("ENTITY_REGISTRY", ctx);
        return runtime.read(ctx, REGISTRY_STORES, (tx) => {
          const { entities, sources } = projectRegistry(tx, ctx, scope);
          if (!entities.has(id)) throw new ApiError("NOT_FOUND", "No such entity in this tenant.");
          const rows = tx
            .all("mappings")
            .filter((m) => m.canonicalEntityId === id)
            .flatMap((mapping) => {
              const source = sources.get(mapping.sourceRecordId);
              return source ? [{ mapping, source }] : [];
            });
          const verified = rows.filter((r) => effectiveMapping([r.mapping], ctx.now));
          const suggested = rows.filter(
            (r) => isPending(r.mapping) && r.source.mappingStatus !== "VERIFIED",
          );
          const historical = rows.filter((r) => !verified.includes(r) && !suggested.includes(r));
          return { verified, suggested, historical };
        });
      }),

    getNativeDetails: (id, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await authorise(access, "entity.view", downstream);
        denyGeneralDelegatedRead(ctx);
        await runtime.assertAvailable("ENTITY_REGISTRY", ctx);
        const master = await runtime.read(ctx, REGISTRY_STORES, (tx) => {
          const { entities, sources } = projectRegistry(tx, ctx, scope);
          const view = entities.get(id);
          if (!view) throw new ApiError("NOT_FOUND", "No such entity in this tenant.");
          const ref = view.entity.masterSourceReference;
          return (
            ref &&
            [...sources.values()].find(
              (s) =>
                s.instance.id === ref.sourceInstanceId &&
                s.record.sourceObjectType === ref.sourceObjectType &&
                s.record.sourceRecordId === ref.sourceRecordId &&
                s.record.namespace === s.instance.companyOrNamespace,
            )
          );
        });
        if (!master) return null;
        const reply = await providers[master.instance.provider].readLive(master.record, downstream);
        return reply.data;
      }),

    registerProvisional: (input, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await authorise(access, "entity.register", downstream);
        const displayName = input.displayName.trim();
        const reason = input.reason.trim();
        if (displayName.length < 2)
          throw new ApiError("VALIDATION_FAILED", "Enter a name of at least two characters.");
        if (!reason) throw new ApiError("VALIDATION_FAILED", "Enter a reason for registration.");
        return runtime.commit(ctx, [...REGISTRY_STORES, "mappingEvents", "users"], (tx) => {
          const { entities, sources } = projectRegistry(tx, ctx, scope);
          const type = tx.all("entityTypes").find((t) => t.code === input.entityTypeCode);
          if (!type || type.status !== "ACTIVE")
            throw new ApiError("VALIDATION_FAILED", "Select an active entity type.");
          const source = input.sourceRecordId ? sources.get(input.sourceRecordId) : undefined;
          if (!source || source.mappingStatus !== "UNMAPPED" || source.nativeMasterEntityId)
            throw new ApiError(
              "VALIDATION_FAILED",
              "Select an unmapped, non-master source record to register a provisional identity.",
            );
          if (input.sourceRecordId && !source)
            throw new ApiError("NOT_FOUND", "No such source record in this tenant.");
          if (source && !source.compatibleTypes.includes(type.code))
            throw new ApiError(
              "INCOMPATIBLE_TYPE",
              `${type.displayName} cannot represent this source object.`,
            );
          const duplicate = [...entities.values()].find(
            (v) =>
              v.entity.status === "PROVISIONAL" &&
              v.entity.entityTypeId === type.id &&
              v.entity.displayName.toLowerCase() === displayName.toLowerCase(),
          );
          if (duplicate)
            throw new ApiError(
              "DUPLICATE_MAPPING",
              `${duplicate.entity.displayId} is already registered as a provisional entity with this name.`,
            );
          const next =
            tx
              .all("entities")
              .filter((e) => e.tenantId === ctx.tenantId)
              .reduce((max, e) => Math.max(max, Number(e.displayId.slice(4)) || 0), 0) + 1;
          const entity: CanonicalEntity = {
            id: `ent-${crypto.randomUUID()}`,
            displayId: `ENT-${String(next).padStart(3, "0")}`,
            tenantId: ctx.tenantId,
            entityTypeId: type.id,
            displayName,
            originatingSource: source?.instance.id ?? null,
            masterSourceReference: null,
            status: "PROVISIONAL",
            verificationStatus: "UNVERIFIED",
            createdAt: ctx.now,
            updatedAt: ctx.now,
            createdBy: tx.get("users", ctx.userId)?.name ?? ctx.userId,
            version: 1,
          };
          tx.add("entities", entity);
          appendEvent(tx, ctx, {
            eventType: "ENTITY_REGISTERED",
            mappingId: null,
            previousValue: null,
            newValue: {
              mappingId: null,
              status: "PROVISIONAL",
              entityDisplayId: entity.displayId,
              entityName: entity.displayName,
              effectiveFrom: null,
              effectiveUntil: null,
              revision: null,
            },
            reason,
            entity,
            source: source ?? null,
          });
          return {
            entity,
            entityType: type,
            originatingSourceName: source?.instance.instanceName ?? null,
            masterReference: null,
            verifiedSourceLinks: 0,
          };
        });
      }),

    resolve: (input, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await authorise(access, "mapping.view", downstream);
        await runtime.assertAvailable("ENTITY_REGISTRY", ctx);
        const asOf = input.asOf ?? ctx.now;
        try {
          toMillis(asOf);
        } catch {
          throw new ApiError("VALIDATION_FAILED", "asOf must include a timezone offset.");
        }
        if (input.sourceRecordIds.length === 0 || input.sourceRecordIds.length > 500)
          throw new ApiError("VALIDATION_FAILED", "Provide between 1 and 500 source record IDs.");
        return runtime.read(ctx, [...REGISTRY_STORES, "accountAssignments"], (tx) => {
          const instance = tx
            .all("sourceInstances")
            .find((i) => i.id === input.sourceInstanceId && i.tenantId === ctx.tenantId);
          if (!instance || !inScope(scope, instance.id))
            throw new ApiError("NOT_FOUND", "No such source instance in this tenant.");
          const mappings = tx.all("mappings").filter((m) => m.tenantId === ctx.tenantId);
          const entities = new Map(tx.all("entities").map((e) => [e.id, e]));
          const results = input.sourceRecordIds.map((sourceRecordId): ResolveResult => {
            if (ctx.demonstration?.workforce) {
              const keys = ctx.demonstration.workforce.externalKeys;
              if (
                input.sourceObjectType !== "EMPLOYEE" ||
                !input.namespace ||
                (keys !== null &&
                  !keys.includes(externalKey(instance.id, input.namespace, sourceRecordId)))
              )
                return {
                  sourceRecordId,
                  resolutionStatus: "RESTRICTED",
                  mappingStatus: null,
                  entityId: null,
                  entityInternalId: null,
                };
            } else if (ctx.demonstration) {
              const allowed = tx
                .all("accountAssignments")
                .filter(
                  (a) =>
                    a.tenantId === ctx.tenantId &&
                    a.userId === ctx.userId &&
                    a.sourceInstanceId === instance.id &&
                    (!input.namespace || a.companyId === input.namespace),
                );
              if (
                ctx.demonstration.organisationIds !== null &&
                !allowed.some((a) => a.ledgerIds.includes(sourceRecordId))
              )
                return {
                  sourceRecordId,
                  resolutionStatus: "RESTRICTED",
                  mappingStatus: null,
                  entityId: null,
                  entityInternalId: null,
                };
            }
            const records = tx
              .all("sourceRecords")
              .filter(
                (r) =>
                  r.tenantId === ctx.tenantId &&
                  r.sourceInstanceId === instance.id &&
                  r.sourceObjectType === input.sourceObjectType &&
                  r.sourceRecordId === sourceRecordId &&
                  (!input.namespace || r.namespace === input.namespace),
              );
            if (records.length > 1)
              throw new ApiError(
                "VALIDATION_FAILED",
                `${sourceRecordId} exists in several namespaces. Specify a namespace.`,
              );
            const record = records[0];
            if (!record)
              return {
                sourceRecordId,
                resolutionStatus: "NOT_FOUND",
                mappingStatus: null,
                entityId: null,
                entityInternalId: null,
              };
            const own = mappings.filter((m) => m.sourceRecordId === record.id);
            const effective = effectiveMapping(own, asOf);
            const entity = effective && entities.get(effective.canonicalEntityId);
            if (entity && ctx.demonstration?.workforce && entity.verificationStatus !== "VERIFIED")
              return {
                sourceRecordId,
                resolutionStatus: "UNRESOLVED",
                mappingStatus: operationalStatus(own, asOf),
                entityId: null,
                entityInternalId: null,
              };
            if (entity && !permittedIdentity(ctx, entity))
              return {
                sourceRecordId,
                resolutionStatus: "RESTRICTED",
                mappingStatus: null,
                entityId: null,
                entityInternalId: null,
              };
            return {
              sourceRecordId,
              resolutionStatus: entity ? "RESOLVED" : "UNRESOLVED",
              mappingStatus: operationalStatus(own, asOf),
              entityId: entity?.displayId ?? null,
              entityInternalId: entity?.id ?? null,
            };
          });
          return { results };
        });
      }),

    getWorkforceAssociationCoverage: (input, options) =>
      runtime.call(options, async (ctx, downstream) => {
        await authorise(access, "mapping.view", downstream);
        const workforce = ctx.demonstration?.workforce;
        if (!workforce || input.asOf !== ctx.now)
          throw new ApiError(
            "ACCESS_DENIED",
            "Association coverage requires a controlled workforce reporting instant.",
          );
        await runtime.assertAvailable("ENTITY_REGISTRY", ctx);
        const { memberIds, externalKeys } = workforce;
        const from = toMillis(reportingDayStart(ctx.now));
        const until = toMillis(ctx.now);
        return runtime.read(ctx, ["entities", "mappings", "sourceRecords"], (tx) => {
          const members = new Map(
            tx
              .all("entities")
              .filter((e) => e.tenantId === ctx.tenantId)
              .flatMap((e) =>
                e.masterSourceReference?.sourceObjectType === "TEAM_MEMBER"
                  ? [[e.id, e.masterSourceReference.sourceRecordId] as const]
                  : [],
              ),
          );
          const records = new Map(
            tx
              .all("sourceRecords")
              .filter((r) => r.tenantId === ctx.tenantId && r.sourceObjectType === "EMPLOYEE")
              .map((r) => [r.id, r]),
          );
          const associations = tx.all("mappings").flatMap((mapping) => {
            const memberId = members.get(mapping.canonicalEntityId);
            const record = records.get(mapping.sourceRecordId);
            if (mapping.tenantId !== ctx.tenantId || !memberId || !record) return [];
            const start = mapping.effectiveFrom ? toMillis(mapping.effectiveFrom) : Infinity;
            const end = mapping.effectiveUntil ? toMillis(mapping.effectiveUntil) : Infinity;
            // Any part of the reporting interval counts, not only the reporting instant.
            const verified = wasVerified(mapping) && start <= until && end > from && start < end;
            if (!verified && !isPending(mapping)) return [];
            const permitted =
              externalKeys === null ||
              externalKeys.includes(
                externalKey(record.sourceInstanceId, record.namespace, record.sourceRecordId),
              );
            return [{ memberId, record, verified, permitted }];
          });
          return [...new Set(input.memberIds)]
            .filter((id) => memberIds === null || memberIds.includes(id))
            .map((memberId) => {
              const own = associations.filter((a) => a.memberId === memberId);
              return {
                memberId,
                // Derived from associations alone; hidden punches are never consulted.
                complete: own.every((a) => a.permitted),
                sources: own
                  .filter((a) => a.permitted && a.verified)
                  .map(({ record }) => ({
                    sourceInstanceId: record.sourceInstanceId,
                    namespace: record.namespace,
                  })),
              };
            });
        });
      }),

    getDashboardSummary: (options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await authorise(access, "dashboard.view", downstream);
        denyGeneralDelegatedRead(ctx);
        return runtime.read(ctx, [...REGISTRY_STORES, "mappingEvents"], (tx): DashboardSummary => {
          const { entities, sources } = projectRegistry(tx, ctx, scope);
          const views = [...sources.values()];
          const instanceIds = [...new Set(views.map((v) => v.instance.id))];
          const instances = instanceIds.flatMap((id) => {
            const own = views.filter((v) => v.instance.id === id);
            const instance = own[0]?.instance;
            return instance ? [{ instance, counts: countStatuses(own), ...coverage(own) }] : [];
          });
          const syncs = instances
            .map((i) => i.instance.lastSuccessfulSync)
            .sort((a, b) => toMillis(b) - toMillis(a));
          const rank = { CONFLICT: 0, SUGGESTED: 1, UNMAPPED: 2, VERIFIED: 3 };
          return {
            totalEntities: entities.size,
            connectedInstances: instances.filter((i) => i.instance.connectionStatus === "CONNECTED")
              .length,
            totalInstances: instances.length,
            counts: countStatuses(views),
            ...coverage(views.filter((v) => v.instance.sourceType === "EXTERNAL_CONNECTOR")),
            activeRecords: views.filter((v) => v.record.sourceStatus === "ACTIVE").length,
            lastSuccessfulSync: syncs[0] ?? null,
            instances,
            attention: views
              .filter((v) => v.mappingStatus !== "VERIFIED" && v.record.sourceStatus === "ACTIVE")
              .sort((a, b) => rank[a.mappingStatus] - rank[b.mappingStatus])
              .slice(0, 6),
            recentChanges: visibleEvents(tx, ctx, scope)
              .filter((e) => e.eventType !== "ENTITY_REGISTERED")
              .slice(0, 6),
          };
        });
      }),
  };
}
