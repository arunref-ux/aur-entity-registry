import { AlertTriangle, Check, CircleDashed, Info, X } from "lucide-react";
import { DetailList } from "@/components/common/page";
import { EVIDENCE_LABELS, StatusBadge } from "@/components/common/status-badge";
import type { Freshness, MappingComparison } from "@/contracts/services";
import type { FieldResult } from "@/domain/matching";
import type { MatchingEvidence } from "@/domain/models";
import { formatDateTime } from "@/domain/time";
import { cn } from "@/lib/utils";

const RESULTS: Record<FieldResult, { label: string; className: string; icon: typeof Check }> = {
  MATCH: { label: "Matching", className: "text-success", icon: Check },
  SIMILAR: { label: "Similar", className: "text-warning", icon: Info },
  DIFFERENT: { label: "Different", className: "text-warning", icon: X },
  MISSING: { label: "Missing", className: "text-muted-foreground", icon: CircleDashed },
  CONFLICT: { label: "Conflicting", className: "text-danger", icon: AlertTriangle },
};

export function FreshnessNotice({ freshness }: { freshness: Freshness }) {
  if (freshness.mode === "LIVE")
    return (
      <p className="text-xs text-muted-foreground">Read from the source application just now.</p>
    );
  return (
    <p role="status" className="rounded-md bg-warning-soft px-3 py-2 text-xs text-warning">
      {freshness.message} Showing cached data last synchronised {formatDateTime(freshness.asOf)}{" "}
      IST.
    </p>
  );
}

export function Comparison({
  data,
  storedEvidence,
}: {
  data: MappingComparison;
  storedEvidence: MatchingEvidence | null;
}) {
  const { source, target, evaluation, targetNative } = data;
  const inConflict = source.mappingStatus === "CONFLICT" && storedEvidence !== null;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2">
        <section aria-label="Source Record" className="rounded-md border border-border bg-card p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Source Record</h3>
            <StatusBadge status={source.record.sourceStatus} />
          </div>
          <DetailList
            items={[
              {
                label: "Name",
                value:
                  evaluation.fields.find((f) => f.key === "name")?.source ??
                  source.record.sourceDisplayName,
              },
              {
                label: "Source ID",
                value: <span className="font-mono">{source.record.sourceRecordId}</span>,
              },
              { label: "Application", value: source.instance.applicationName },
              { label: "Source Instance", value: source.instance.instanceName },
              { label: "Object type", value: source.record.sourceObjectType },
              { label: "Namespace", value: source.record.namespace },
            ]}
          />
          <div className="mt-3">
            <FreshnessNotice freshness={data.sourceFreshness} />
          </div>
        </section>
        <section aria-label="Target Entity" className="rounded-md border border-border bg-card p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Target Entity</h3>
            <StatusBadge status={target.entity.status} />
          </div>
          <DetailList
            items={[
              { label: "Name", value: targetNative?.name ?? target.entity.displayName },
              {
                label: "Entity ID",
                value: <span className="font-mono">{target.entity.displayId}</span>,
              },
              {
                label: "Owning Application",
                value:
                  targetNative?.owningApplication ??
                  target.originatingSourceName ??
                  "Entity Registry only",
              },
              {
                label: "Native Record ID",
                value: <span className="font-mono">{target.masterReference ?? "None"}</span>,
              },
              ...(targetNative?.details.filter((d) =>
                ["Job profile", "Affiliated organisation", "Role", "Organisation"].includes(
                  d.label,
                ),
              ) ?? []),
            ]}
          />
          {data.targetNotice && (
            <p className="mt-3 rounded-md bg-warning-soft px-3 py-2 text-xs text-warning">
              {data.targetNotice}
            </p>
          )}
        </section>
      </div>

      <section
        aria-label="Evidence"
        className="overflow-hidden rounded-md border border-border bg-card"
      >
        <div className="border-b border-border px-4 py-3">
          <p className="text-sm font-semibold">
            {inConflict ? "Conflicting evidence" : EVIDENCE_LABELS[evaluation.label]}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {inConflict && "More than one entity is a plausible target. "}
            {evaluation.explanation}
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]" aria-label="Field comparison">
            <thead className="bg-muted/60 text-xs text-muted-foreground">
              <tr>
                {["Field", "Source", "Target", "Result"].map((h) => (
                  <th key={h} scope="col" className="px-4 py-2 text-left font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {evaluation.fields.map((field) => {
                const { label, className, icon: Icon } = RESULTS[field.result];
                return (
                  <tr key={field.key} className="border-t border-border">
                    <th scope="row" className="px-4 py-2 text-left font-medium">
                      {field.label}
                    </th>
                    <td className="px-4 py-2">{field.source ?? "Not held"}</td>
                    <td className="px-4 py-2">{field.target ?? "Not held"}</td>
                    <td className="px-4 py-2">
                      <span className={cn("inline-flex items-center gap-1 font-medium", className)}>
                        <Icon className="size-3.5" aria-hidden />
                        {label}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
