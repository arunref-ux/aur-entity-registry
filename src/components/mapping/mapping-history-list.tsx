import { StatusBadge } from "@/components/common/status-badge";
import type { SourceRecordView } from "@/contracts/services";
import { formatDateTime } from "@/domain/time";

/** Earlier decisions for one source record, including rejected candidates. */
export function MappingHistoryList({ source }: { source: SourceRecordView }) {
  if (source.history.length === 0) return null;
  return (
    <section aria-label="Earlier decisions" className="rounded-md border border-border bg-card">
      <h3 className="border-b border-border px-4 py-2.5 text-sm font-semibold">
        Earlier decisions
      </h3>
      <ul className="divide-y divide-border">
        {source.history.map(({ mapping, entity }) => (
          <li key={mapping.id} className="px-4 py-2.5 text-sm">
            <p className="flex flex-wrap items-center gap-2">
              {entity.entity.displayName}
              <span className="font-mono text-xs text-muted-foreground">
                {entity.entity.displayId}
              </span>
              <StatusBadge
                status={mapping.mappingStatus === "REJECTED" ? "REJECTED" : "INACTIVE"}
              />
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {mapping.effectiveFrom &&
                `Effective ${formatDateTime(mapping.effectiveFrom)} to ${mapping.effectiveUntil ? formatDateTime(mapping.effectiveUntil) : "open"}. `}
              {mapping.changeReason}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Evidence used: {mapping.matchingEvidence.explanation}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
