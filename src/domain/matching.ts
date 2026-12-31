import type { EvidenceLabel, MatchingEvidence, MatchingMethod, SourceAttributes } from "./models";

/** Deterministic, explainable field comparison. No scores and no automatic verification. */

export type FieldResult = "MATCH" | "SIMILAR" | "DIFFERENT" | "MISSING" | "CONFLICT";

export interface FieldComparison {
  key: string;
  label: string;
  source: string | null;
  target: string | null;
  result: FieldResult;
}

export interface ComparableIdentity {
  name: string;
  attributes: SourceAttributes;
}

export interface MatchEvaluation {
  label: EvidenceLabel;
  method: MatchingMethod;
  explanation: string;
  fields: FieldComparison[];
  fingerprint: string;
}

/** Authoritative fields identify exactly one record: a mismatch is a conflict, not a difference. */
const FIELDS: { key: string; label: string; authoritative?: boolean }[] = [
  { key: "hrReference", label: "Team Management reference", authoritative: true },
  { key: "gstin", label: "GSTIN", authoritative: true },
  { key: "contactCode", label: "Business Contacts reference", authoritative: true },
  { key: "mobile", label: "Mobile" },
  { key: "email", label: "Email" },
  { key: "department", label: "Department" },
  { key: "organisation", label: "Organisation" },
  { key: "city", label: "City" },
];

export const attributeLabel = (key: string): string =>
  FIELDS.find((f) => f.key === key)?.label ?? key;

const normalise = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, " ");
const comparable = (key: string, value: string): string =>
  key === "mobile" ? value.replace(/\D/g, "").slice(-10) : normalise(value);

export function compareNames(a: string, b: string): FieldResult {
  const left = normalise(a).replace(/\./g, "").split(" ");
  const right = normalise(b).replace(/\./g, "").split(" ");
  if (left.join(" ") === right.join(" ")) return "MATCH";
  if (left.length < 2 || right.length < 2 || left.at(-1) !== right.at(-1)) return "DIFFERENT";
  const [first = "", other = ""] = [left[0], right[0]];
  const initialsAgree = (first.length === 1 || other.length === 1) && first[0] === other[0];
  return initialsAgree || first === other ? "SIMILAR" : "DIFFERENT";
}

export function evaluateMatch(
  source: ComparableIdentity,
  target: ComparableIdentity,
): MatchEvaluation {
  const nameResult = compareNames(source.name, target.name);
  const fields: FieldComparison[] = [
    { key: "name", label: "Name", source: source.name, target: target.name, result: nameResult },
  ];
  for (const { key, label, authoritative } of FIELDS) {
    const s = source.attributes[key] || null;
    const t = target.attributes[key] || null;
    if (!s && !t) continue;
    let result: FieldResult = "MISSING";
    if (s && t) {
      if (comparable(key, s) === comparable(key, t)) result = "MATCH";
      else result = authoritative ? "CONFLICT" : "DIFFERENT";
    }
    fields.push({ key, label, source: s, target: t, result });
  }

  const matched = (key: string) => fields.some((f) => f.key === key && f.result === "MATCH");
  const authoritativeMatch = FIELDS.find((f) => f.authoritative && matched(f.key));
  const conflict = fields.find((f) => f.result === "CONFLICT");
  const nameAgrees = nameResult === "MATCH" || nameResult === "SIMILAR";
  const agreeing = fields.filter((f) => f.result === "MATCH" || f.result === "SIMILAR");
  const fingerprint = JSON.stringify(
    fields.map((f) => [
      f.key,
      f.source && comparable(f.key, f.source),
      f.target && comparable(f.key, f.target),
    ]),
  );
  const done = (
    label: EvidenceLabel,
    method: MatchingMethod,
    explanation: string,
  ): MatchEvaluation => ({ label, method, explanation, fields, fingerprint });

  if (conflict)
    return done(
      "CONFLICTING",
      "MANUAL_SELECTION",
      `${conflict.label} differs: the source holds ${conflict.source} but the target is ${conflict.target}.`,
    );
  if (authoritativeMatch)
    return done(
      "STRONG_IDENTIFIER",
      "EXACT_AUTHORITATIVE_IDENTIFIER",
      `${authoritativeMatch.label} is identical in both records.`,
    );
  // Email alone is never enough: addresses are reused between people (BR-17).
  if ((matched("mobile") && agreeing.length >= 2) || (matched("email") && nameAgrees))
    return done(
      "MULTIPLE_ATTRIBUTES",
      "MULTIPLE_CORROBORATING_ATTRIBUTES",
      `${agreeing.map((f) => f.label).join(", ")} agree across both records. No authoritative identifier is available.`,
    );
  if (nameAgrees)
    return done(
      "SIMILAR_NAME",
      "NAME_SIMILARITY",
      "Only the name is similar. Name similarity alone is not proof of identity.",
    );
  return done(
    "NONE",
    "MANUAL_SELECTION",
    "No supporting evidence was found between these records.",
  );
}

export const toEvidence = (e: MatchEvaluation): MatchingEvidence => ({
  label: e.label,
  explanation: e.explanation,
  fingerprint: e.fingerprint,
});

/**
 * Chooses candidates for one source record. More than one plausible target, or strong
 * identifiers that point to different targets, is a conflict that needs a person (BR-08).
 */
export function selectCandidates<T extends { evaluation: MatchEvaluation }>(
  all: T[],
): { status: "SUGGESTED" | "CONFLICT"; candidates: T[] } | null {
  const by = (label: EvidenceLabel) => all.filter((c) => c.evaluation.label === label);
  const strong = by("STRONG_IDENTIFIER");
  // Contradicted candidates still matter when authoritative identifiers split across targets.
  const authoritative = all.filter((c) =>
    c.evaluation.fields.some(
      (f) => FIELDS.some((key) => key.authoritative && key.key === f.key) && f.result === "MATCH",
    ),
  );
  if (authoritative.length > 1) return { status: "CONFLICT", candidates: authoritative };
  const tier = [strong, by("MULTIPLE_ATTRIBUTES"), by("SIMILAR_NAME")].find((t) => t.length > 0);
  if (!tier) return null;
  return { status: tier.length === 1 ? "SUGGESTED" : "CONFLICT", candidates: tier };
}
