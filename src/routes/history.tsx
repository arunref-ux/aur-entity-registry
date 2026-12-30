import { createFileRoute } from "@tanstack/react-router";
import { useId } from "react";
import { z } from "zod";
import { DataTable, Mono, type Column } from "@/components/common/data-table";
import { ClearFilters, FilterSelect, SearchField } from "@/components/common/filters";
import { PageHeader, Panel, RequirePermission } from "@/components/common/page";
import { EVENT_LABELS, statusLabel } from "@/components/common/status-badge";
import { EventDrawer } from "@/components/history/event-drawer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { MappingEvent, MappingSnapshot } from "@/domain/models";
import { formatDateTime } from "@/domain/time";
import { useApi } from "@/hooks/use-api";
import { useFilterOptions } from "@/hooks/use-filter-options";
import { pageHead, tableSearch, text, toDirection } from "@/lib/search-params";

export const Route = createFileRoute("/history")({
  validateSearch: z.object({
    ...tableSearch("performedAt", "desc"),
    from: text,
    to: text,
    eventType: text,
    application: text,
    performedBy: text,
    entityId: text,
    event: text,
  }),
  head: () => pageHead("Mapping History", "Append-only record of every mapping decision."),
  component: () => (
    <RequirePermission permission="history.view">
      <HistoryPage />
    </RequirePermission>
  ),
});

const mappingText = (value: MappingSnapshot | null) =>
  value ? `${value.entityDisplayId ?? ""} ${statusLabel(value.status)}` : "None";

const isDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
const dayStart = (value: string) => (isDate(value) ? `${value}T00:00:00+05:30` : undefined);
const dayAfter = (value: string) =>
  isDate(value)
    ? new Date(Date.parse(`${value}T00:00:00+05:30`) + 86_400_000).toISOString()
    : undefined;

function DateFilter({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs text-muted-foreground">
        {label}
      </label>
      <Input
        id={id}
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 bg-card md:text-xs"
      />
    </div>
  );
}

function HistoryPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const options = useFilterOptions();
  const update = (change: Partial<typeof search>) =>
    void navigate({ to: ".", search: (prev) => ({ ...prev, page: 1, ...change }), replace: true });
  const open = (event: string) =>
    void navigate({ to: ".", search: (prev) => ({ ...prev, event }) });
  const query = useApi(
    ["history", { ...search, event: "" }],
    (s) =>
      s.audit.listHistory({
        search: search.q,
        page: search.page,
        sort: search.sort,
        direction: toDirection(search.direction),
        from: dayStart(search.from),
        until: dayAfter(search.to),
        eventType: search.eventType,
        application: search.application,
        performedBy: search.performedBy,
        entityId: search.entityId,
      }),
    { keepPrevious: true },
  );
  const entities = useApi(["entity-options"], async (s) => {
    const first = await s.entityRegistry.listEntities({ pageSize: 100, sort: "displayName" });
    return first;
  });
  const columns: Column<MappingEvent>[] = [
    {
      header: "Date and Time",
      sort: "performedAt",
      className: "whitespace-nowrap",
      cell: (e) => formatDateTime(e.performedAt),
    },
    { header: "Event", sort: "eventType", cell: (e) => EVENT_LABELS[e.eventType] },
    { header: "Source Application", cell: (e) => e.sourceApplication ?? "None" },
    {
      header: "Source Record",
      cell: (e) =>
        e.sourceRecordId ? (
          <>
            <Mono>{e.sourceRecordId}</Mono> {e.sourceDisplayName}
          </>
        ) : (
          "None"
        ),
    },
    {
      header: "Entity",
      cell: (e) => (
        <>
          {e.entityName} <Mono>{e.entityDisplayId}</Mono>
        </>
      ),
    },
    { header: "Previous Mapping", cell: (e) => mappingText(e.previousValue) },
    { header: "New Mapping", cell: (e) => mappingText(e.newValue) },
    { header: "Performed By", sort: "performedBy", cell: (e) => e.performedBy },
    {
      header: "Reason",
      cell: (e) => (
        <span className="line-clamp-2 min-w-40 max-w-64">{e.reason ?? "None given"}</span>
      ),
    },
    {
      header: "Details",
      cell: (e) => (
        <Button
          variant="outline"
          size="sm"
          onClick={() => open(e.eventId)}
          aria-label={`Details of ${EVENT_LABELS[e.eventType]} ${e.sourceRecordId ?? e.entityDisplayId}`}
        >
          Details
        </Button>
      ),
    },
  ];
  return (
    <>
      <PageHeader
        section="Entity Management"
        title="Mapping History"
        description="Every decision is kept. Entries cannot be edited or deleted."
      />
      <Panel className="mb-3 p-3">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <SearchField
            value={search.q}
            onChange={(q) => update({ q })}
            placeholder="Record, entity or reason"
          />
          <DateFilter label="From date" value={search.from} onChange={(from) => update({ from })} />
          <DateFilter label="To date" value={search.to} onChange={(to) => update({ to })} />
          <FilterSelect
            label="Event type"
            value={search.eventType}
            options={Object.entries(EVENT_LABELS).map(([value, label]) => ({ value, label }))}
            onChange={(eventType) => update({ eventType })}
          />
          <FilterSelect
            label="Source application"
            value={search.application}
            options={options.applications}
            onChange={(application) => update({ application })}
          />
          <FilterSelect
            label="Entity"
            value={search.entityId}
            options={(entities.data?.items ?? []).map((v) => ({
              value: v.entity.id,
              label: `${v.entity.displayName} (${v.entity.displayId})`,
            }))}
            onChange={(entityId) => update({ entityId })}
          />
          <FilterSelect
            label="Performed by"
            value={search.performedBy}
            options={(query.data?.performers ?? []).map((p) => ({ value: p, label: p }))}
            onChange={(performedBy) => update({ performedBy })}
          />
          <ClearFilters
            active={Boolean(
              search.q ||
              search.from ||
              search.to ||
              search.eventType ||
              search.application ||
              search.entityId ||
              search.performedBy,
            )}
            onClear={() => void navigate({ to: ".", search: {}, replace: true })}
          />
        </div>
      </Panel>
      <Panel>
        <DataTable
          label="Mapping history"
          columns={columns}
          query={query}
          rowKey={(e) => e.eventId}
          state={search}
          onStateChange={update}
          emptyTitle="No history matches these filters"
          emptyText="Change or clear the filters to see more events."
        />
      </Panel>
      {search.event && (
        <EventDrawer key={search.event} eventId={search.event} onClose={() => open("")} />
      )}
    </>
  );
}
