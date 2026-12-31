import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { DataTable, Mono, type Column } from "@/components/common/data-table";
import { ClearFilters, FilterSelect, SearchField } from "@/components/common/filters";
import { PageHeader, Panel, RequirePermission } from "@/components/common/page";
import { StatusBadge, statusLabel } from "@/components/common/status-badge";
import { Button } from "@/components/ui/button";
import type { EntityView } from "@/contracts/services";
import { formatDateTime } from "@/domain/time";
import { useApi } from "@/hooks/use-api";
import { useFilterOptions } from "@/hooks/use-filter-options";
import { pageHead, tableSearch, text, toDirection } from "@/lib/search-params";

export const Route = createFileRoute("/entities/")({
  validateSearch: z.object({
    ...tableSearch("displayId"),
    entityType: text,
    application: text,
    status: text,
    verification: text,
  }),
  head: () => pageHead("Entities", "Canonical business identities and their verified sources."),
  component: () => (
    <RequirePermission permission="entity.view">
      <EntitiesPage />
    </RequirePermission>
  ),
});

const statuses = (values: string[]) =>
  values.map((value) => ({ value, label: statusLabel(value) }));

const COLUMNS: Column<EntityView>[] = [
  { header: "Entity ID", sort: "displayId", cell: (v) => <Mono>{v.entity.displayId}</Mono> },
  {
    header: "Entity Name",
    sort: "displayName",
    cell: (v) => (
      <Link
        to="/entities/$entityId"
        params={{ entityId: v.entity.id }}
        className="font-medium text-primary underline-offset-2 hover:underline"
      >
        {v.entity.displayName}
      </Link>
    ),
  },
  { header: "Entity Type", sort: "entityType", cell: (v) => v.entityType.displayName },
  {
    header: "Originating Source",
    sort: "origin",
    cell: (v) => v.originatingSourceName ?? "Registered manually",
  },
  {
    header: "Master Reference",
    sort: "master",
    cell: (v) => <Mono>{v.masterReference ?? "None"}</Mono>,
  },
  {
    header: "Verified Source Links",
    sort: "links",
    cell: (v) => <span className="tabular-nums">{v.verifiedSourceLinks}</span>,
  },
  { header: "Status", cell: (v) => <StatusBadge status={v.entity.status} /> },
  {
    header: "Verification Status",
    sort: "verification",
    cell: (v) => <StatusBadge status={v.entity.verificationStatus} />,
  },
  {
    header: "Last Updated",
    sort: "updatedAt",
    className: "whitespace-nowrap",
    cell: (v) => formatDateTime(v.entity.updatedAt),
  },
  {
    header: "Actions",
    cell: (v) => (
      <Button asChild variant="outline" size="sm">
        <Link
          to="/entities/$entityId"
          params={{ entityId: v.entity.id }}
          aria-label={`View ${v.entity.displayId} ${v.entity.displayName}`}
        >
          View
        </Link>
      </Button>
    ),
  },
];

function EntitiesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const options = useFilterOptions();
  const update = (change: Partial<typeof search>) =>
    void navigate({ to: ".", search: (prev) => ({ ...prev, page: 1, ...change }), replace: true });
  const query = useApi(
    ["entities", search],
    (s) =>
      s.entityRegistry.listEntities({
        ...search,
        search: search.q,
        direction: toDirection(search.direction),
      }),
    { keepPrevious: true },
  );
  return (
    <>
      <PageHeader
        section="Entity Management"
        title="Entities"
        description="Canonical identities. Business details stay in the owning applications."
      />
      <Panel className="mb-3 p-3">
        <p className="text-sm text-muted-foreground">
          Entities are registered from connected applications and connectors. To register a new
          identity, select an unmapped source record in Entity Mapping.
        </p>
        <Link
          to="/mapping"
          search={{ mappingStatus: "UNMAPPED" }}
          className="text-sm text-primary hover:underline"
        >
          Open unmapped source records
        </Link>
      </Panel>
      <Panel className="mb-3 p-3">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <SearchField
            value={search.q}
            onChange={(q) => update({ q })}
            placeholder="Name, entity ID or reference"
          />
          <FilterSelect
            label="Entity type"
            value={search.entityType}
            options={options.entityTypes}
            onChange={(entityType) => update({ entityType })}
          />
          <FilterSelect
            label="Source application"
            value={search.application}
            options={options.applications}
            onChange={(application) => update({ application })}
          />
          <FilterSelect
            label="Status"
            value={search.status}
            options={statuses(["ACTIVE", "INACTIVE", "PROVISIONAL", "ARCHIVED"])}
            onChange={(status) => update({ status })}
          />
          <FilterSelect
            label="Verification status"
            value={search.verification}
            options={statuses(["VERIFIED", "UNVERIFIED", "REQUIRES_REVIEW"])}
            onChange={(verification) => update({ verification })}
          />
          <ClearFilters
            active={Boolean(
              search.q ||
              search.entityType ||
              search.application ||
              search.status ||
              search.verification,
            )}
            onClear={() => void navigate({ to: ".", search: {}, replace: true })}
          />
        </div>
      </Panel>
      <Panel>
        <DataTable
          label="Entities"
          columns={COLUMNS}
          query={query}
          rowKey={(v) => v.entity.id}
          state={search}
          onStateChange={update}
          emptyTitle="No entities match these filters"
          emptyText="Change or clear the filters to see more entities."
        />
      </Panel>
    </>
  );
}
