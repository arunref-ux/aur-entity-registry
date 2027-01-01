import { ApiError, type CallContext, type RequestOptions } from "@/contracts/api";
import type {
  AccessControlService,
  EntityMappingService,
  EntityView,
  MappingCandidate,
  NativeDetails,
  SourceRecordView,
} from "@/contracts/services";
import type { InstanceScope, Permission } from "@/domain/access";
import {
  evaluateMatch,
  selectCandidates,
  toEvidence,
  type MatchEvaluation,
} from "@/domain/matching";
import { effectiveMapping, findOverlap, isPending } from "@/domain/mapping-rules";
import type { EntityMapping, IsoTimestamp, MappingEventType } from "@/domain/models";
import { formatDateTime, toMillis } from "@/domain/time";
import type { SimulationRuntime } from "../runtime";
import type { StoreName } from "../storage/schema";
import type { WriteTx } from "../storage/transaction";
import { authorise, denyGeneralDelegatedRead } from "./access-control";
import { appendEvent, snapshotOf } from "./audit";
import { listSourceViews, readSource, type ProviderMap } from "./connector-registry";
import { matches, matchesSearch } from "./paging";
import { projectRegistry, REGISTRY_STORES, type RegistryProjection } from "./projections";

const OWNER_STORES: StoreName[] = ["teamMembers", "businessContacts", "esslEmployees"];
const COMMAND_STORES: StoreName[] = [...REGISTRY_STORES, ...OWNER_STORES, "mappingEvents", "users"];

const required = (reason: string | undefined, message: string): string => {
  const value = reason?.trim();
  if (!value) throw new ApiError("VALIDATION_FAILED", message);
  return value;
};

function validTimestamp(value: string, label: string): void {
  try {
    toMillis(value);
  } catch {
    throw new ApiError("VALIDATION_FAILED", `${label} is not a valid date and time.`);
  }
}

/** The master source record of an entity, when the actor may see it. */
const masterRecord = (projection: RegistryProjection, view: EntityView) => {
  const ref = view.entity.masterSourceReference;
  return (
    ref &&
    [...projection.sources.values()].find(
      (s) =>
        s.instance.id === ref.sourceInstanceId &&
        s.record.sourceObjectType === ref.sourceObjectType &&
        s.record.sourceRecordId === ref.sourceRecordId &&
        s.record.namespace === s.instance.companyOrNamespace,
    )
  );
};

/** One mapping command: checks shared by every state change, and its paired audit entry. */
class MappingCommand {
  readonly projection: RegistryProjection;
  constructor(
    private readonly tx: WriteTx,
    private readonly ctx: CallContext,
    scope: InstanceScope,
  ) {
    this.projection = projectRegistry(tx, ctx, scope);
  }

  mappingsOf(sourceKey: string): EntityMapping[] {
    return this.tx.all("mappings").filter((m) => m.sourceRecordId === sourceKey);
  }

  /** Loads a mapping within tenant and scope and rejects stale revisions (BR-13). */
  load(mappingId: string, expectedRevision: number) {
    const mapping = this.tx.get("mappings", mappingId);
    const source = mapping && this.projection.sources.get(mapping.sourceRecordId);
    const entity = mapping && this.projection.entities.get(mapping.canonicalEntityId);
    if (!mapping || !source || !entity)
      throw new ApiError("NOT_FOUND", "No such mapping in this tenant.");
    if (mapping.revision !== expectedRevision) this.stale();
    return { mapping, source, entity };
  }

  stale(): never {
    throw new ApiError(
      "STALE_REVISION",
      "This mapping was changed by someone else. Refresh to see the latest version, then try again.",
    );
  }

  /** Tenant, entity status and type compatibility (BR-01, BR-02, BR-15). */
  assertTarget(source: SourceRecordView, target: EntityView): void {
    this.assertExternalOperation(source);
    if (target.entity.tenantId !== source.record.tenantId)
      throw new ApiError("ACCESS_DENIED", "Mappings across tenants are not permitted.");
    if (!source.compatibleTypes.includes(target.entityType.code))
      throw new ApiError(
        "INCOMPATIBLE_TYPE",
        `A ${target.entityType.displayName} entity cannot be mapped to this source object.`,
      );
    if (target.entity.status === "ARCHIVED" || target.entity.status === "INACTIVE")
      throw new ApiError("VALIDATION_FAILED", "The target entity is not active.");
  }

  assertExternalOperation(source: SourceRecordView): void {
    if (source.nativeMasterEntityId)
      throw new ApiError(
        "VALIDATION_FAILED",
        "Native Master Reference: this authoritative association is owned by its native application and cannot be reassigned, rejected or deactivated here.",
      );
  }

  assertWindow(sourceKey: string, from: IsoTimestamp, replacing?: string): void {
    validTimestamp(from, "Effective from");
    if (toMillis(from) > toMillis(this.ctx.now))
      throw new ApiError("VALIDATION_FAILED", "Effective from cannot be in the future.");
    const overlap = findOverlap(this.mappingsOf(sourceKey), from, replacing);
    if (overlap)
      throw new ApiError(
        "DUPLICATE_MAPPING",
        `This source record already has a verified mapping effective from ${formatDateTime(overlap.effectiveFrom ?? from)}${overlap.effectiveUntil ? ` until ${formatDateTime(overlap.effectiveUntil)}` : ""}. Two verified mappings cannot overlap.`,
      );
  }

  /** Saves the change and appends its audit event in the same transaction (BR-18). */
  record(
    eventType: MappingEventType,
    next: EntityMapping,
    source: SourceRecordView,
    reason: string | null,
    previous: MappingCandidate | null,
  ): EntityMapping {
    const target = this.projection.entities.get(next.canonicalEntityId);
    if (!target) throw new ApiError("NOT_FOUND", "No such entity in this tenant.");
    this.tx.put("mappings", next);
    appendEvent(this.tx, this.ctx, {
      eventType,
      mappingId: next.id,
      previousValue: previous && snapshotOf(previous.mapping, previous.entity.entity),
      newValue: snapshotOf(next, target.entity),
      reason,
      entity: target.entity,
      source,
    });
    return next;
  }

  revise(mapping: EntityMapping, change: Partial<EntityMapping>): EntityMapping {
    return {
      ...mapping,
      ...change,
      updatedAt: this.ctx.now,
      revision: mapping.revision + 1,
    };
  }

  verifiedFields(from: IsoTimestamp, reason: string | null) {
    return {
      mappingStatus: "VERIFIED" as const,
      verifiedBy: this.tx.get("users", this.ctx.userId)?.name ?? this.ctx.userId,
      verifiedAt: this.ctx.now,
      effectiveFrom: from,
      effectiveUntil: null,
      changeReason: reason,
    };
  }

  rejectOthers(source: SourceRecordView, exceptId: string | undefined, reason: string): void {
    for (const other of this.mappingsOf(source.record.id).filter(isPending)) {
      if (other.id === exceptId) continue;
      const entity = this.projection.entities.get(other.canonicalEntityId);
      if (!entity)
        throw new ApiError(
          "ACCESS_DENIED",
          "Another candidate is outside your permitted scope. Ask a tenant administrator to review.",
        );
      this.record(
        "SUGGESTION_REJECTED",
        this.revise(other, { mappingStatus: "REJECTED", changeReason: reason }),
        source,
        reason,
        { mapping: other, entity },
      );
    }
  }
}

export function createEntityMapping(
  runtime: SimulationRuntime,
  access: AccessControlService,
  providers: ProviderMap,
): EntityMappingService {
  /** Confirming identity needs current evidence, so both owning applications must respond. */
  const currentEvidence = async (
    projection: RegistryProjection,
    source: SourceRecordView,
    target: EntityView,
    downstream: RequestOptions,
  ) => {
    const live = (await providers[source.instance.provider].readLive(source.record, downstream))
      .data;
    const master = masterRecord(projection, target);
    if (target.entity.masterSourceReference && !master)
      throw new ApiError(
        "SOURCE_UNAVAILABLE",
        "The target's authoritative master record is unavailable in your permitted scope. Verification is blocked.",
      );
    const native = master
      ? (await providers[master.instance.provider].readLive(master.record, downstream)).data
      : null;
    return evaluateMatch(
      { name: live.name, attributes: live.attributes },
      { name: native?.name ?? target.entity.displayName, attributes: native?.attributes ?? {} },
    );
  };

  const project = (ctx: CallContext, scope: InstanceScope) =>
    runtime.read(ctx, REGISTRY_STORES, (tx) => projectRegistry(tx, ctx, scope));

  const evaluateTargets = async (
    projection: RegistryProjection,
    source: SourceRecordView,
    attributes: Record<string, string>,
    sourceName: string,
    targets: EntityView[],
    downstream: RequestOptions,
  ): Promise<
    { entity: EntityView; native: NativeDetails | null; evaluation: MatchEvaluation }[]
  > => {
    const masters = targets.flatMap((t) => {
      const record = masterRecord(projection, t);
      return record ? [{ id: t.entity.id, record }] : [];
    });
    const native = new Map<string, NativeDetails>();
    for (const provider of new Set(masters.map((m) => m.record.instance.provider))) {
      const own = masters.filter((m) => m.record.instance.provider === provider);
      const reply = await providers[provider].readLiveMany(
        own.map((m) => m.record.record),
        downstream,
      );
      for (const m of own) {
        const found = reply.data.get(m.record.record.id);
        if (found) native.set(m.id, found);
      }
    }
    return targets.map((entity) => {
      const found = native.get(entity.entity.id) ?? null;
      return {
        entity,
        native: found,
        evaluation: evaluateMatch(
          { name: sourceName, attributes },
          {
            name: found?.name ?? entity.entity.displayName,
            attributes: found?.attributes ?? {},
          },
        ),
      };
    });
  };

  /** Authorises, then runs a command atomically. */
  const command = <T>(
    permission: Permission,
    options: RequestOptions | undefined,
    before: (
      projection: RegistryProjection,
      downstream: RequestOptions,
    ) => Promise<MatchEvaluation | void>,
    run: (
      cmd: MappingCommand,
      ctx: CallContext,
      tx: WriteTx,
      evidence: MatchEvaluation | void,
    ) => T,
  ) =>
    runtime.call(options, async (ctx, downstream) => {
      const scope = await authorise(access, permission, downstream);
      const stamp = await runtime.read(ctx, [...REGISTRY_STORES, ...OWNER_STORES], (tx) =>
        JSON.stringify([...REGISTRY_STORES, ...OWNER_STORES].map((store) => tx.all(store))),
      );
      const evidence = await before(await project(ctx, scope), downstream);
      return runtime.commit(ctx, COMMAND_STORES, (tx) => {
        if (
          evidence &&
          stamp !==
            JSON.stringify([...REGISTRY_STORES, ...OWNER_STORES].map((store) => tx.all(store)))
        )
          throw new ApiError(
            "STALE_REVISION",
            "Identity evidence changed during the decision. Refresh the comparison and decide again.",
          );
        return run(new MappingCommand(tx, ctx, scope), ctx, tx, evidence);
      });
    });

  return {
    listMappings: (query, options) =>
      listSourceViews(runtime, access, "mapping.view", query, options),

    getMapping: (id, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await authorise(access, "mapping.view", downstream);
        denyGeneralDelegatedRead(ctx);
        return runtime.read(ctx, REGISTRY_STORES, (tx) => {
          const mapping = tx.get("mappings", id);
          if (!mapping || !projectRegistry(tx, ctx, scope).sources.has(mapping.sourceRecordId))
            throw new ApiError("NOT_FOUND", "No such mapping in this tenant.");
          return mapping;
        });
      }),

    compare: (sourceRecordId, entityId, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await authorise(access, "mapping.view", downstream);
        denyGeneralDelegatedRead(ctx);
        const projection = await project(ctx, scope);
        const source = projection.sources.get(sourceRecordId);
        const target = projection.entities.get(entityId);
        if (!source || !target)
          throw new ApiError("NOT_FOUND", "The source record or entity was not found.");
        const reading = await readSource(
          providers,
          source.instance.provider,
          source.record,
          ctx,
          downstream,
        );
        const master = masterRecord(projection, target);
        const targetReading = master
          ? await readSource(providers, master.instance.provider, master.record, ctx, downstream)
          : null;
        return {
          source,
          sourceAttributes: reading.attributes,
          sourceFreshness: reading.freshness,
          target,
          targetNative: targetReading?.native ?? null,
          targetNotice:
            targetReading?.freshness.mode === "CACHED"
              ? `${targetReading.freshness.message} Showing cached identifiers from ${formatDateTime(targetReading.freshness.asOf)}.`
              : master
                ? null
                : "This identity has no master record in a source application.",
          evaluation: evaluateMatch(
            {
              name: reading.native?.name ?? source.record.sourceDisplayName,
              attributes: reading.attributes,
            },
            {
              name: targetReading?.native?.name ?? target.entity.displayName,
              attributes: targetReading?.attributes ?? {},
            },
          ),
        };
      }),

    searchTargets: (input, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await authorise(access, "mapping.manual", downstream);
        const projection = await project(ctx, scope);
        const source = projection.sources.get(input.sourceRecordId);
        if (!source) throw new ApiError("NOT_FOUND", "No such source record in this tenant.");
        if (source.nativeMasterEntityId)
          throw new ApiError(
            "VALIDATION_FAILED",
            "Native Master Reference: use its shared native identifier directly; no self-reconciliation is required.",
          );
        const targets = [...projection.entities.values()].filter(
          (t) =>
            source.compatibleTypes.includes(t.entityType.code) &&
            (t.entity.status === "ACTIVE" || t.entity.status === "PROVISIONAL") &&
            matches(input.entityType, t.entityType.code) &&
            matchesSearch(input.search, [
              t.entity.displayName,
              t.entity.displayId,
              t.masterReference,
            ]),
        );
        const reading = await readSource(
          providers,
          source.instance.provider,
          source.record,
          ctx,
          downstream,
        );
        const rank = {
          STRONG_IDENTIFIER: 0,
          MULTIPLE_ATTRIBUTES: 1,
          SIMILAR_NAME: 2,
          CONFLICTING: 3,
          NONE: 4,
        };
        return (
          await evaluateTargets(
            projection,
            source,
            reading.attributes,
            reading.native?.name ?? source.record.sourceDisplayName,
            targets,
            downstream,
          )
        )
          .sort((a, b) => rank[a.evaluation.label] - rank[b.evaluation.label])
          .slice(0, 25);
      }),

    confirm: (input, options) =>
      command(
        "mapping.review",
        options,
        async (projection, downstream) => {
          for (const source of projection.sources.values()) {
            const found = source.pending.find((p) => p.mapping.id === input.mappingId);
            if (found) return currentEvidence(projection, source, found.entity, downstream);
          }
          return undefined;
        },
        (cmd, ctx, _tx, evidence) => {
          const { mapping, source, entity } = cmd.load(input.mappingId, input.expectedRevision);
          if (!isPending(mapping))
            throw new ApiError("VALIDATION_FAILED", "Only a suggested mapping can be confirmed.");
          cmd.assertTarget(source, entity);
          if (
            !evidence ||
            evidence.fingerprint !==
              (input.reviewedFingerprint ?? mapping.matchingEvidence.fingerprint)
          )
            throw new ApiError(
              "STALE_REVISION",
              "Identity evidence has changed. Refresh the comparison and make a fresh decision.",
            );
          // BR-07 / BR-08: weak or conflicting evidence needs an explicit human justification.
          const weak =
            mapping.mappingStatus === "CONFLICT" ||
            ["SIMILAR_NAME", "CONFLICTING", "NONE"].includes(evidence.label);
          const reason = weak
            ? required(
                input.reason,
                "Enter a reason: the evidence is conflicting or based on the name only.",
              )
            : input.reason?.trim() || null;
          const from = input.effectiveFrom ?? ctx.now;
          cmd.assertWindow(source.record.id, from);
          cmd.rejectOthers(
            source,
            mapping.id,
            `${entity.entity.displayId} was confirmed instead. ${reason ?? ""}`.trim(),
          );
          return cmd.record(
            "MAPPING_CONFIRMED",
            cmd.revise(mapping, {
              ...cmd.verifiedFields(from, reason),
              matchingEvidence: toEvidence(evidence),
              matchingMethod: evidence.method,
            }),
            source,
            reason,
            { mapping, entity },
          );
        },
      ),

    reject: (input, options) =>
      command(
        "mapping.review",
        options,
        async () => {},
        (cmd) => {
          const { mapping, source, entity } = cmd.load(input.mappingId, input.expectedRevision);
          if (!isPending(mapping))
            throw new ApiError("VALIDATION_FAILED", "Only a suggested mapping can be rejected.");
          cmd.assertExternalOperation(source);
          const reason = required(input.reason, "Enter a reason for the rejection.");
          const rejected = cmd.record(
            "SUGGESTION_REJECTED",
            cmd.revise(mapping, { mappingStatus: "REJECTED", changeReason: reason }),
            source,
            reason,
            { mapping, entity },
          );
          // A conflict with a single remaining candidate is an ordinary suggestion again.
          const remaining = cmd.mappingsOf(source.record.id).filter(isPending);
          const last = remaining[0];
          if (last && remaining.length === 1 && last.mappingStatus === "CONFLICT") {
            const lastEntity = cmd.projection.entities.get(last.canonicalEntityId);
            if (lastEntity)
              cmd.record(
                "MAPPING_SUGGESTED",
                cmd.revise(last, { mappingStatus: "SUGGESTED" }),
                source,
                "Only one candidate remains after the other was rejected.",
                { mapping: last, entity: lastEntity },
              );
          }
          return rejected;
        },
      ),

    establishManual: (input, options) =>
      runtime.call(options, async (_ctx, outer) => {
        // Replacing an established identity is a stronger right than creating a first link.
        if (input.replaceVerified) await authorise(access, "mapping.correct", outer);
        const reply = await command(
          "mapping.manual",
          outer,
          async (projection, downstream) => {
            const source = projection.sources.get(input.sourceRecordId);
            const target = projection.entities.get(input.entityId);
            if (!source || !target)
              throw new ApiError("NOT_FOUND", "The source record or entity was not found.");
            return currentEvidence(projection, source, target, downstream);
          },
          (cmd, ctx, _tx, evidence) => {
            const source = cmd.projection.sources.get(input.sourceRecordId);
            const target = cmd.projection.entities.get(input.entityId);
            if (!source || !target)
              throw new ApiError("NOT_FOUND", "The source record or entity was not found.");
            if (source.concurrencyToken !== input.concurrencyToken) cmd.stale();
            cmd.assertTarget(source, target);
            if (
              !evidence ||
              (input.reviewedFingerprint && input.reviewedFingerprint !== evidence.fingerprint)
            )
              throw new ApiError(
                "STALE_REVISION",
                "Identity evidence has changed. Refresh the comparison and make a fresh decision.",
              );
            const reason = required(input.reason, "Enter a reason for the manual mapping.");
            const from = input.effectiveFrom ?? ctx.now;
            const mappings = cmd.mappingsOf(source.record.id);
            const current = effectiveMapping(mappings, ctx.now);
            if (current && !input.replaceVerified)
              throw new ApiError(
                "DUPLICATE_MAPPING",
                "This source record already has a verified mapping. Confirm explicitly that you want to replace it.",
              );
            if (current?.canonicalEntityId === target.entity.id)
              throw new ApiError(
                "VALIDATION_FAILED",
                "This entity is already the verified target.",
              );
            cmd.assertWindow(source.record.id, from, current?.id);

            let previous: MappingCandidate | null = null;
            if (current) {
              const entity = cmd.projection.entities.get(current.canonicalEntityId);
              if (!entity) throw new ApiError("NOT_FOUND", "The current target was not found.");
              if (toMillis(from) < toMillis(current.effectiveFrom ?? from))
                throw new ApiError(
                  "VALIDATION_FAILED",
                  "Effective from cannot be earlier than the mapping being replaced.",
                );
              previous = { mapping: current, entity };
              cmd.record(
                "MAPPING_DEACTIVATED",
                cmd.revise(current, {
                  mappingStatus: "INACTIVE",
                  effectiveUntil: from,
                  changeReason: reason,
                }),
                source,
                reason,
                previous,
              );
            }
            const candidate = mappings.find(
              (m) => isPending(m) && m.canonicalEntityId === target.entity.id,
            );
            cmd.rejectOthers(
              source,
              candidate?.id,
              `${target.entity.displayId} was selected manually instead. ${reason}`,
            );
            const fields = {
              ...cmd.verifiedFields(from, reason),
              matchingEvidence: toEvidence(evidence),
            };
            const next: EntityMapping = candidate
              ? cmd.revise(candidate, { ...fields, matchingMethod: "MANUAL_SELECTION" })
              : {
                  id: `map-${crypto.randomUUID()}`,
                  tenantId: ctx.tenantId,
                  canonicalEntityId: target.entity.id,
                  sourceRecordId: source.record.id,
                  matchingMethod: "MANUAL_SELECTION",
                  createdAt: ctx.now,
                  updatedAt: ctx.now,
                  revision: 1,
                  ...fields,
                };
            return cmd.record(
              current ? "MAPPING_CORRECTED" : "MAPPING_MANUALLY_ESTABLISHED",
              next,
              source,
              reason,
              previous ?? (candidate ? { mapping: candidate, entity: target } : null),
            );
          },
        );
        return reply.data;
      }),

    deactivate: (input, options) =>
      command(
        "mapping.deactivate",
        options,
        async () => {},
        (cmd, ctx, tx) => {
          const { mapping, source, entity } = cmd.load(input.mappingId, input.expectedRevision);
          if (!effectiveMapping([mapping], ctx.now))
            throw new ApiError(
              "VALIDATION_FAILED",
              "Only a currently effective verified mapping can be deactivated.",
            );
          cmd.assertExternalOperation(source);
          const reason = required(input.reason, "Enter a reason for the deactivation.");
          validTimestamp(input.effectiveUntil, "Effective date");
          const until = toMillis(input.effectiveUntil);
          if (until < toMillis(mapping.effectiveFrom ?? input.effectiveUntil))
            throw new ApiError(
              "VALIDATION_FAILED",
              "The effective date cannot be earlier than the start of the mapping.",
            );
          const next = cmd.record(
            "MAPPING_DEACTIVATED",
            cmd.revise(mapping, {
              // A future end date leaves the mapping verified until that moment.
              mappingStatus: until <= toMillis(ctx.now) ? "INACTIVE" : "VERIFIED",
              effectiveUntil: input.effectiveUntil,
              changeReason: reason,
            }),
            source,
            reason,
            { mapping, entity },
          );
          return next;
        },
      ),

    refreshSuggestions: (options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await authorise(access, "mapping.review", downstream);
        const projection = await project(ctx, scope);
        const unmapped = [...projection.sources.values()].filter(
          (v) =>
            v.mappingStatus === "UNMAPPED" &&
            v.record.sourceStatus === "ACTIVE" &&
            !v.nativeMasterEntityId,
        );
        const proposals: {
          source: SourceRecordView;
          status: "SUGGESTED" | "CONFLICT";
          candidates: { entity: EntityView; evaluation: MatchEvaluation }[];
        }[] = [];
        let suppressed = 0;
        for (const source of unmapped) {
          const targets = [...projection.entities.values()].filter(
            (t) =>
              t.entity.status === "ACTIVE" && source.compatibleTypes.includes(t.entityType.code),
          );
          const live = await providers[source.instance.provider].readLive(
            source.record,
            downstream,
          );
          const evaluated = await evaluateTargets(
            projection,
            source,
            live.data.attributes,
            live.data.name,
            targets,
            downstream,
          );
          const fresh = evaluated.filter((c) => {
            const rejected = source.history.some(
              (h) =>
                h.mapping.mappingStatus === "REJECTED" &&
                h.mapping.canonicalEntityId === c.entity.entity.id &&
                h.mapping.matchingEvidence.fingerprint === c.evaluation.fingerprint,
            );
            if (rejected) suppressed += 1;
            return !rejected;
          });
          const selected = selectCandidates(fresh);
          if (selected) proposals.push({ source, ...selected });
        }
        return runtime.commit(ctx, COMMAND_STORES, (tx) => {
          const cmd = new MappingCommand(tx, ctx, scope);
          let suggested = 0;
          let conflicts = 0;
          for (const { source, status, candidates } of proposals) {
            const current = cmd.projection.sources.get(source.record.id);
            if (current?.concurrencyToken !== source.concurrencyToken) continue;
            if (status === "CONFLICT") conflicts += 1;
            else suggested += 1;
            for (const { entity, evaluation } of candidates)
              cmd.record(
                "MAPPING_SUGGESTED",
                {
                  id: `map-${crypto.randomUUID()}`,
                  tenantId: ctx.tenantId,
                  canonicalEntityId: entity.entity.id,
                  sourceRecordId: source.record.id,
                  mappingStatus: status,
                  matchingMethod: evaluation.method,
                  matchingEvidence: toEvidence(evaluation),
                  verifiedBy: null,
                  verifiedAt: null,
                  effectiveFrom: null,
                  effectiveUntil: null,
                  createdAt: ctx.now,
                  updatedAt: ctx.now,
                  changeReason: null,
                  revision: 1,
                },
                source,
                evaluation.explanation,
                null,
              );
          }
          return { checked: unmapped.length, suggested, conflicts, suppressed };
        });
      }),
  };
}
