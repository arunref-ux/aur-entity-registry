import { Panel } from "@/components/common/page";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  calendarDate,
  formatINR,
  type Enrichment,
  type IntelligenceResult,
} from "@/domain/financial";
import { formatDateTime } from "@/domain/time";
const stateLabel = (state: Enrichment<unknown>["state"]) =>
  ({
    AVAILABLE: "Available",
    UNRESOLVED: "Identity unresolved",
    NO_NATIVE_REFERENCE: "No native reference",
    RESTRICTED: "Restricted",
    UNAVAILABLE: "Source unavailable",
    NOT_REQUIRED: "Not required",
  })[state];
export function IntelligenceResultView({
  result,
  onReview,
}: {
  result: IntelligenceResult;
  onReview: (recordId: string, ledgerId: string) => void;
}) {
  return (
    <>
      <Panel
        title="Intelligence Result"
        actions={
          <Badge variant="outline">
            {result.status === "COMPLETE"
              ? "Complete"
              : result.status === "PARTIAL"
                ? "Partial information"
                : "Source unavailable"}
          </Badge>
        }
      >
        <div className="space-y-4 p-4">
          <p className="text-sm">{result.summary}</p>
          <p className="text-xs text-muted-foreground">
            {result.input.questionId} · {result.input.persona.replaceAll("_", " ")} ·{" "}
            {result.input.companyId} · As of {formatDateTime(result.input.asOf)} IST
          </p>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Metric
              title="Eligible outstanding · over 90 days"
              value={
                result.totalOutstandingMinor === null
                  ? "Unavailable"
                  : formatINR(result.totalOutstandingMinor)
              }
            />
            <Metric
              title="Source ledger count"
              value={
                result.status === "UNAVAILABLE" ? "Unavailable" : String(result.sourceLedgerCount)
              }
            />
            <Metric
              title="Resolved organisation count"
              value={
                result.input.mode === "ACCOUNTING_ONLY"
                  ? "Not assessed"
                  : String(result.resolvedOrganisationCount)
              }
            />
            <Metric
              title="Unresolved source records"
              value={
                result.input.mode === "ACCOUNTING_ONLY"
                  ? "Not assessed"
                  : String(result.unresolvedSourceCount)
              }
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {result.freshness
              ? `Tally synchronised ${formatDateTime(result.freshness)} IST.`
              : "No financial source freshness available."}{" "}
            Ledger counts are not a definitive unique-customer count. Enrichment never changes the
            accounting total.
          </p>
          {(result.input.questionId === "FI-03" || result.input.questionId === "FI-04") &&
            result.totalOutstandingMinor !== null && (
              <p className="text-sm">
                Assessed matches: {formatINR(result.questionOutstandingMinor ?? 0)} · Unassessed
                groups: {result.unassessedCount}
              </p>
            )}
          {!!result.qualifications.length && (
            <ul
              className="space-y-1 rounded-md border border-warning/30 bg-warning-soft p-3 text-xs text-warning"
              aria-label="Qualifications"
            >
              {result.qualifications.map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ul>
          )}
        </div>
        {result.totalOutstandingMinor !== null && (
          <div className="overflow-x-auto border-t border-border">
            <table className="w-full text-left text-xs" aria-label="Financial intelligence results">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  {[
                    "Customer / Ledger",
                    "Outstanding >90 days",
                    "Oldest overdue",
                    "Contact person",
                    "Latest visible interaction",
                    "Open deal value",
                    "Identity / Details",
                  ].map((h) => (
                    <th key={h} className="whitespace-nowrap px-4 py-2.5 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {result.rows.map((row) => (
                  <tr key={row.key} className="align-top">
                    <td className="min-w-36 px-4 py-3">
                      <p className="font-medium">{row.name}</p>
                      <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                        {row.ledgers.map((l) => l.ledgerId).join(" + ")}
                      </p>
                      {row.assessment === "UNASSESSED" && (
                        <Badge variant="outline" className="mt-1">
                          Unassessed
                        </Badge>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-medium tabular-nums">
                      {formatINR(row.outstandingMinor)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{row.oldestDaysOverdue} days</td>
                    <td className="min-w-32 px-4 py-3">
                      {row.contacts.state === "AVAILABLE"
                        ? row.contacts.value?.contacts
                            .map((c) => `${c.person.name} · ${c.role}`)
                            .join("; ") ||
                          (row.contacts.completeness === "LIMITED"
                            ? "No contact visible within your scope"
                            : "No applicable contact")
                        : stateLabel(row.contacts.state)}
                      {row.contacts.completeness === "LIMITED" && (
                        <p className="mt-1 text-muted-foreground">Limited contact scope</p>
                      )}
                    </td>
                    <td className="min-w-32 px-4 py-3">
                      {row.interactions.state === "AVAILABLE"
                        ? row.interactions.value?.[0]
                          ? formatDateTime(row.interactions.value[0].at)
                          : row.interactions.completeness === "LIMITED"
                            ? "No interaction visible within your scope"
                            : "No recorded interaction in business scope"
                        : stateLabel(row.interactions.state)}
                      {row.interactions.state === "AVAILABLE" && (
                        <p className="mt-1 text-muted-foreground">
                          {row.interactions.completeness === "LIMITED"
                            ? "Limited interaction scope"
                            : "Complete applicable business scope"}
                        </p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {row.deals.state === "AVAILABLE"
                        ? row.deals.value?.length
                          ? formatINR(row.deals.value.reduce((s, d) => s + d.valueMinor, 0))
                          : row.deals.completeness === "LIMITED"
                            ? "No open deals visible within your team scope"
                            : "No open deals"
                        : stateLabel(row.deals.state)}
                      {row.deals.completeness === "LIMITED" && (
                        <p className="mt-1 text-muted-foreground">Visible team-scoped value only</p>
                      )}
                    </td>
                    <td className="min-w-44 px-4 py-3">
                      <Badge variant="outline">{row.identityStatus}</Badge>
                      <details className="mt-2">
                        <summary className="cursor-pointer font-medium text-primary">
                          Details · {row.name}
                        </summary>
                        <div className="mt-2 min-w-64 space-y-3 rounded border border-border bg-muted/20 p-3">
                          <p>
                            Registry:{" "}
                            <span className="font-mono">{row.entityDisplayId ?? "Unresolved"}</span>{" "}
                            · Native organisation:{" "}
                            <span className="font-mono">
                              {row.organisationId ?? "Not available"}
                            </span>
                          </p>
                          <div>
                            <p className="mb-1 font-semibold">Invoice evidence (INR)</p>
                            {row.invoices.map((i) => (
                              <p key={i.id} className="mb-1">
                                {i.number} · Due {i.dueDate} · {i.daysOverdue} days ·{" "}
                                {formatINR(i.outstandingMinor)}
                                <span className="block text-muted-foreground">
                                  Original {formatINR(i.originalMinor)} · Applied payments{" "}
                                  {formatINR(
                                    i.payments
                                      .filter(
                                        (a) => a.effectiveDate <= calendarDate(result.input.asOf),
                                      )
                                      .reduce((s, a) => s + a.amountMinor, 0),
                                  )}{" "}
                                  · Applied credits{" "}
                                  {formatINR(
                                    i.credits
                                      .filter(
                                        (a) => a.effectiveDate <= calendarDate(result.input.asOf),
                                      )
                                      .reduce((s, a) => s + a.amountMinor, 0),
                                  )}
                                </span>
                              </p>
                            ))}
                          </div>
                          {row.contacts.value?.contacts.map((c) => (
                            <p key={c.person.id}>
                              {c.person.name} · {c.role}
                              <br />
                              {c.person.email} · {c.person.mobile}
                            </p>
                          ))}
                          {row.interactions.value?.map((i) => (
                            <p key={i.id}>
                              {formatDateTime(i.at)} · {i.type}: {i.summary}
                            </p>
                          ))}
                          {row.deals.value?.map((d) => (
                            <p key={d.id}>
                              {d.name} · {formatINR(d.valueMinor)}
                            </p>
                          ))}
                          {row.ledgers.map((l) => (
                            <Button
                              key={l.id}
                              variant="outline"
                              size="sm"
                              className="mr-1 mt-1"
                              onClick={() => onReview(l.sourceRecordId, l.ledgerId)}
                            >
                              Review {l.ledgerId} mapping
                            </Button>
                          ))}
                        </div>
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!result.rows.length && (
              <p className="p-5 text-sm text-muted-foreground">
                No assessed customers match this question. Review qualifications for incomplete
                evidence.
              </p>
            )}
          </div>
        )}
      </Panel>
      <Panel
        title="Execution Trace"
        className="mt-4"
        actions={
          <span className="font-mono text-[10px] text-muted-foreground">
            {result.correlationId}
          </span>
        }
      >
        <div className="divide-y divide-border">
          {result.trace.map((step, n) => (
            <details key={n} className="px-4 py-3">
              <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-xs">
                <span className="font-mono text-muted-foreground">
                  {String(n + 1).padStart(2, "0")}
                </span>
                <span className="font-semibold">{step.service}</span>
                <span>{step.operation}</span>
                <Badge variant="outline" className="ml-auto">
                  {step.status}
                </Badge>
                <span className="text-muted-foreground">
                  {step.sourceCount} source · {step.resultCount} result · {step.durationMs} ms
                </span>
              </summary>
              <div className="mt-2 space-y-2 rounded bg-muted/50 p-3 text-xs">
                <p>{step.summary}</p>
                <p className="font-mono">{step.correlationId}</p>
                <p className="font-medium">Sanitised request</p>
                <pre className="whitespace-pre-wrap break-all text-[11px]">
                  {JSON.stringify(step.request, null, 2)}
                </pre>
              </div>
            </details>
          ))}
        </div>
      </Panel>
    </>
  );
}
function Metric({ title, value }: { title: string; value: string }) {
  return (
    <div className="rounded-md border border-border bg-muted/30 p-3">
      <p className="text-[11px] text-muted-foreground">{title}</p>
      <p className="mt-1 text-lg font-semibold tracking-tight tabular-nums">{value}</p>
    </div>
  );
}
