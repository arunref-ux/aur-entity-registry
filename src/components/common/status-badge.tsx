import { AlertTriangle, Check, Circle, CircleDashed, Clock, HelpCircle, X } from "lucide-react";
import type { ComponentType } from "react";
import type { EvidenceLabel, MappingEventType, MatchingMethod } from "@/domain/models";
import { cn } from "@/lib/utils";

type Tone = "success" | "warning" | "danger" | "neutral";
const TONES: Record<Tone, string> = {
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  neutral: "bg-neutral-soft text-neutral",
};

/** Every status carries an icon and a word, so colour is never the only signal. */
const STATUSES: Record<
  string,
  { label: string; tone: Tone; icon: ComponentType<{ className?: string }> }
> = {
  VERIFIED: { label: "Verified", tone: "success", icon: Check },
  SUGGESTED: { label: "Suggested", tone: "warning", icon: HelpCircle },
  CONFLICT: { label: "Conflict", tone: "danger", icon: AlertTriangle },
  UNMAPPED: { label: "Unmapped", tone: "neutral", icon: CircleDashed },
  REJECTED: { label: "Rejected", tone: "neutral", icon: X },
  ACTIVE: { label: "Active", tone: "success", icon: Circle },
  INACTIVE: { label: "Inactive", tone: "neutral", icon: Circle },
  PROVISIONAL: { label: "Provisional", tone: "warning", icon: Clock },
  ARCHIVED: { label: "Archived", tone: "neutral", icon: Circle },
  UNVERIFIED: { label: "Unverified", tone: "neutral", icon: CircleDashed },
  REQUIRES_REVIEW: { label: "Requires Review", tone: "danger", icon: AlertTriangle },
  CONNECTED: { label: "Connected", tone: "success", icon: Check },
  UNAVAILABLE: { label: "Unavailable", tone: "danger", icon: AlertTriangle },
  DISCONNECTED: { label: "Disconnected", tone: "neutral", icon: X },
};

export const statusLabel = (status: string): string => STATUSES[status]?.label ?? status;

export function StatusBadge({ status }: { status: string }) {
  const {
    label,
    tone,
    icon: Icon,
  } = STATUSES[status] ?? {
    label: status,
    tone: "neutral" as const,
    icon: Circle,
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-sm px-1.5 py-0.5 text-xs font-medium",
        TONES[tone],
      )}
    >
      <Icon className="size-3" aria-hidden />
      {label}
    </span>
  );
}

export const EVIDENCE_LABELS: Record<EvidenceLabel, string> = {
  STRONG_IDENTIFIER: "Strong identifier match",
  MULTIPLE_ATTRIBUTES: "Multiple attribute match",
  SIMILAR_NAME: "Similar name",
  CONFLICTING: "Conflicting evidence",
  NONE: "No supporting evidence",
};
export const METHOD_LABELS: Record<MatchingMethod, string> = {
  EXISTING_VERIFIED_REFERENCE: "Existing verified reference",
  EXACT_AUTHORITATIVE_IDENTIFIER: "Exact authoritative identifier",
  MULTIPLE_CORROBORATING_ATTRIBUTES: "Multiple corroborating attributes",
  NAME_SIMILARITY: "Name similarity",
  MANUAL_SELECTION: "Manual selection",
};
export const EVENT_LABELS: Record<MappingEventType, string> = {
  ENTITY_REGISTERED: "Entity registered",
  MAPPING_SUGGESTED: "Mapping suggested",
  MAPPING_CONFIRMED: "Mapping confirmed",
  SUGGESTION_REJECTED: "Suggestion rejected",
  MAPPING_MANUALLY_ESTABLISHED: "Mapping manually established",
  MAPPING_DEACTIVATED: "Mapping deactivated",
  MAPPING_CORRECTED: "Mapping corrected",
};
