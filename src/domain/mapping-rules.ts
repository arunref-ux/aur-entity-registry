import type {
  EntityMapping,
  EntityType,
  IsoTimestamp,
  OperationalStatus,
  SourceObjectType,
} from "./models";
import { toMillis } from "./time";

/** Verified at some point, whether still current or since deactivated. */
export const wasVerified = (m: EntityMapping): boolean =>
  m.verifiedAt !== null &&
  m.effectiveFrom !== null &&
  (m.mappingStatus === "VERIFIED" || m.mappingStatus === "INACTIVE");

/** Inclusive effectiveFrom, exclusive effectiveUntil (BR-14). */
export function isEffectiveAt(m: EntityMapping, at: IsoTimestamp): boolean {
  if (!wasVerified(m) || m.effectiveFrom === null) return false;
  const t = toMillis(at);
  return (
    t >= toMillis(m.effectiveFrom) && (m.effectiveUntil === null || t < toMillis(m.effectiveUntil))
  );
}

export const effectiveMapping = (
  mappings: readonly EntityMapping[],
  at: IsoTimestamp,
): EntityMapping | undefined => mappings.find((m) => isEffectiveAt(m, at));

export const isPending = (m: EntityMapping): boolean =>
  m.mappingStatus === "SUGGESTED" || m.mappingStatus === "CONFLICT";

/** Operational status is always derived, never stored beside the historical decisions. */
export function operationalStatus(
  mappings: readonly EntityMapping[],
  at: IsoTimestamp,
): OperationalStatus {
  if (effectiveMapping(mappings, at)) return "VERIFIED";
  if (mappings.some((m) => m.mappingStatus === "CONFLICT")) return "CONFLICT";
  if (mappings.some((m) => m.mappingStatus === "SUGGESTED")) return "SUGGESTED";
  return "UNMAPPED";
}

/** Finds a verified mapping whose window overlaps [from, open-ended) (BR-04). */
export const findOverlap = (
  mappings: readonly EntityMapping[],
  from: IsoTimestamp,
  excludeId?: string,
): EntityMapping | undefined =>
  mappings.find(
    (m) =>
      m.id !== excludeId &&
      wasVerified(m) &&
      (m.effectiveUntil === null || toMillis(m.effectiveUntil) > toMillis(from)) &&
      m.effectiveFrom !== m.effectiveUntil,
  );

export const isCompatible = (type: EntityType, source: SourceObjectType): boolean =>
  type.status === "ACTIVE" && type.supportedSourceTypes.includes(source);

/** Changes whenever any mapping of the source record changes (BR-13). */
export const concurrencyToken = (mappings: readonly EntityMapping[]): string =>
  mappings
    .map((m) => `${m.id}:${m.revision}`)
    .sort()
    .join("|") || "none";
