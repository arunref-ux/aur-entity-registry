import { DetailList } from "@/components/common/page";
import { ErrorState, LoadingState } from "@/components/common/states";
import { EVENT_LABELS, statusLabel } from "@/components/common/status-badge";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { MappingSnapshot } from "@/domain/models";
import { formatDateTime } from "@/domain/time";
import { useApi } from "@/hooks/use-api";

function Snapshot({ title, value }: { title: string; value: MappingSnapshot | null }) {
  return (
    <section aria-label={title} className="rounded-md border border-border bg-card p-4">
      <h3 className="mb-3 text-sm font-semibold">{title}</h3>
      {value ? (
        <DetailList
          items={[
            { label: "Status", value: statusLabel(value.status) },
            {
              label: "Entity",
              value: `${value.entityName ?? ""} (${value.entityDisplayId ?? ""})`,
            },
            {
              label: "Effective from",
              value: value.effectiveFrom ? formatDateTime(value.effectiveFrom) : "Not effective",
            },
            {
              label: "Effective until",
              value: value.effectiveUntil ? formatDateTime(value.effectiveUntil) : "Open",
            },
            { label: "Revision", value: value.revision ?? "Not applicable" },
            ...(value.evidence
              ? [
                  { label: "Evidence used", value: value.evidence.explanation },
                  { label: "Reviewed values", value: value.evidence.fingerprint },
                ]
              : []),
          ]}
        />
      ) : (
        <p className="text-sm text-muted-foreground">No mapping existed.</p>
      )}
    </section>
  );
}

export function EventDrawer({ eventId, onClose }: { eventId: string; onClose: () => void }) {
  const query = useApi(["event", eventId], (s) => s.audit.getEvent(eventId));
  const event = query.data;
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto bg-background p-0 sm:max-w-xl">
        <div className="border-b border-border bg-card px-5 py-4 pr-12">
          <SheetTitle className="text-base">
            {event ? EVENT_LABELS[event.eventType] : "History event"}
          </SheetTitle>
          <SheetDescription className="text-xs">
            Permanent record. It cannot be edited or deleted.
          </SheetDescription>
        </div>
        <div className="space-y-4 p-5">
          {query.error ? (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          ) : !event ? (
            <LoadingState />
          ) : (
            <>
              <DetailList
                items={[
                  { label: "Performed by", value: event.performedBy },
                  { label: "Date and time", value: `${formatDateTime(event.performedAt)} IST` },
                  { label: "Source application", value: event.sourceApplication ?? "None" },
                  {
                    label: "Source record",
                    value: event.sourceRecordId
                      ? `${event.sourceRecordId} ${event.sourceDisplayName ?? ""}`
                      : "None",
                  },
                  { label: "Reason", value: event.reason ?? "None given" },
                  {
                    label: "Correlation ID",
                    value: <span className="font-mono text-xs">{event.correlationId}</span>,
                  },
                ]}
              />
              <Snapshot title="Before" value={event.previousValue} />
              <Snapshot title="After" value={event.newValue} />
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
