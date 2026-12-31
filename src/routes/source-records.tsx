import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { DataTable, Mono, type Column } from "@/components/common/data-table";
import { ClearFilters, FilterSelect, SearchField } from "@/components/common/filters";
import { PageHeader, Panel, RequirePermission } from "@/components/common/page";
import { StatusBadge, statusLabel } from "@/components/common/status-badge";
import { SourceDetailsDrawer } from "@/components/entities/source-details-drawer";
import { Button } from "@/components/ui/button";
import type { SourceRecordView } from "@/contracts/services";
import { formatDateTime } from "@/domain/time";
import { useApi, usePermissions } from "@/hooks/use-api";
import { useFilterOptions } from "@/hooks/use-filter-options";
import { pageHead, tableSearch, text, toDirection } from "@/lib/search-params";

export const Route = createFileRoute("/source-records")({
  validateSearch: z.object({
    ...tableSearch("sourceRecordId"),
    application: text,
    instance: text,
    entityType: text,
    mappingStatus: text,
    sourceStatus: text,
    connection: text,
    sourceType: text,
    record: text,
  }),
  head: () =>
    pageHead("Source Records", "Records discovered from native applications and connectors."),
  component: () => (
    <RequirePermission permission="source.view">
      <SourceRecordsPage />
    </RequirePermission>
  ),
});

const statusOptions = (values: string[]) =>
  values.map((value) => ({ value, label: statusLabel(value) }));

function SourceRecordsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { can } = usePermissions();
  const options = useFilterOptions();
  const update = (change: Partial<typeof search>) =>
    void navigate({ to: ".", search: (prev) => ({ ...prev, page: 1, ...change }), replace: true });
  const open = (record: string) =>
    void navigate({ to: ".", search: (prev) => ({ ...prev, record }) });
  const query = useApi(
    ["source-records", { ...search, record: "" }],
    (s) =>
      s.connectorRegistry.listSourceRecords({
        search: search.q,
        page: search.page,
        sort: search.sort,
        direction: toDirection(search.direction),
        application: search.application,
        instanceId: search.instance,
        entityType: search.entityType,
        mappingStatus: search.mappingStatus,
        sourceStatus: search.sourceStatus,
        connection: search.connection,
        sourceType: search.sourceType,
      }),
    { keepPrevious: true },
  );
  const filtered = Boolean(
    search.q ||
    search.application ||
    search.instance ||
    search.entityType ||
    search.mappingStatus ||
    search.sourceStatus ||
    search.connection ||
    search.sourceType,
  );
  const columns: Column<SourceRecordView>[] = [
    { header: "Source Application", sort: "application", cell: (v) => v.instance.applicationName },
    { header: "Source Instance", sort: "instance", cell: (v) => v.instance.instanceName },
    {
      header: "Source Record ID",
      sort: "sourceRecordId",
      cell: (v) => <Mono>{v.record.sourceRecordId}</Mono>,
    },
    { header: "Source Name", sort: "sourceDisplayName", cell: (v) => v.record.sourceDisplayName },
    { header: "Source Object Type", cell: (v) => <Mono>{v.record.sourceObjectType}</Mono> },
    {
      header: "Linked Entity",
      cell: (v) =>
        v.linked ? (
          <Link
            to="/entities/$entityId"
            params={{ entityId: v.linked.entity.entity.id }}
            className="text-primary underline-offset-2 hover:underline"
          >
            {v.linked.entity.entity.displayId}
          </Link>
        ) : (
          <span className="text-muted-foreground">None</span>
        ),
    },
    {
      header: "Mapping Status",
      sort: "mappingStatus",
      cell: (v) => <StatusBadge status={v.mappingStatus} />,
    },
    {
      header: "Source Status",
      sort: "sourceStatus",
      cell: (v) => <StatusBadge status={v.record.sourceStatus} />,
    },
    {
      header: "Last Synchronised",
      sort: "lastSyncedAt",
      className: "whitespace-nowrap",
      cell: (v) => formatDateTime(v.record.lastSyncedAt),
    },
    {
      header: "Actions",
      cell: (v) => {
        const verb = v.nativeMasterEntityId
          ? "View native reference"
          : v.mappingStatus === "UNMAPPED" && can("mapping.manual")
            ? "Establish mapping"
            : v.mappingStatus !== "VERIFIED" && can("mapping.review")
              ? "Review mapping"
              : "View mapping";
        return (
          <div className="flex gap-1">
            <Button
              variant="outline"
              size="sm"
              onClick={() => open(v.record.id)}
              aria-label={`Details of ${v.record.sourceRecordId} ${v.record.sourceDisplayName}`}
            >
              Details
            </Button>
            <Button asChild variant="ghost" size="sm">
              <Link
                to="/mapping"
                search={{ instance: v.instance.id, record: v.record.id }}
                aria-label={`${verb} for ${v.record.sourceRecordId} ${v.record.sourceDisplayName}`}
              >
                {verb}
              </Link>
            </Button>
          </div>
        );
      },
    },
  ];
  return (
    <>
      <PageHeader
        section="Entity Management"
        title="Source Records"
        description="Read-only records owned by native applications and external connectors."
      />
      <Panel className="mb-3 p-3">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <SearchField
            value={search.q}
            onChange={(q) => update({ q })}
            placeholder="ID, name or entity"
          />
          <FilterSelect
            label="Application"
            value={search.application}
            options={options.applications}
            onChange={(application) => update({ application, instance: "" })}
          />
          <FilterSelect
            label="Source instance"
            value={search.instance}
            options={options.instancesFor(search.application)}
            onChange={(instance) => update({ instance })}
          />
          <FilterSelect
            label="Entity type"
            value={search.entityType}
            options={options.entityTypes}
            onChange={(entityType) => update({ entityType })}
          />
          <FilterSelect
            label="Mapping status"
            value={search.mappingStatus}
            options={statusOptions(["UNMAPPED", "SUGGESTED", "CONFLICT", "VERIFIED"])}
            onChange={(mappingStatus) => update({ mappingStatus })}
          />
          <FilterSelect
            label="Source status"
            value={search.sourceStatus}
            options={statusOptions(["ACTIVE", "INACTIVE"])}
            onChange={(sourceStatus) => update({ sourceStatus })}
          />
          <FilterSelect
            label="Source kind"
            value={search.sourceType}
            options={[
              { value: "NATIVE_APPLICATION", label: "Native application" },
              { value: "EXTERNAL_CONNECTOR", label: "External connector" },
            ]}
            onChange={(sourceType) => update({ sourceType })}
          />
          <FilterSelect
            label="Connection"
            value={search.connection}
            options={statusOptions(["CONNECTED", "UNAVAILABLE"])}
            onChange={(connection) => update({ connection })}
          />
          <ClearFilters
            active={filtered}
            onClear={() => void navigate({ to: ".", search: {}, replace: true })}
          />
        </div>
      </Panel>
      <Panel>
        <DataTable
          label="Source records"
          columns={columns}
          query={query}
          rowKey={(v) => v.record.id}
          state={search}
          onStateChange={update}
          emptyTitle="No source records match these filters"
          emptyText="Change or clear the filters to see more records."
        />
      </Panel>
      {search.record && (
        <SourceDetailsDrawer
          key={search.record}
          sourceRecordId={search.record}
          onClose={() => open("")}
        />
      )}
    </>
  );
}
