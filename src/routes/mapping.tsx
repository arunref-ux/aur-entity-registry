import { createFileRoute } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { z } from "zod";
import { DataTable, Mono, type Column } from "@/components/common/data-table";
import { ClearFilters, FilterSelect, SearchField } from "@/components/common/filters";
import { PageHeader, Panel, RequirePermission } from "@/components/common/page";
import { InlineError } from "@/components/common/states";
import { EVIDENCE_LABELS, StatusBadge } from "@/components/common/status-badge";
import { ReviewDrawer } from "@/components/mapping/review-drawer";
import { Button } from "@/components/ui/button";
import type { SourceRecordView, StatusCounts } from "@/contracts/services";
import { formatDateTime } from "@/domain/time";
import { useApi, useCommand, usePermissions } from "@/hooks/use-api";
import { useSimulation } from "@/hooks/use-simulation";
import { useFilterOptions } from "@/hooks/use-filter-options";
import { pageHead, tableSearch, text, toDirection } from "@/lib/search-params";
import { cn } from "@/lib/utils";

const FILTERS = {
  application: text,
  instance: text,
  namespace: text,
  entityType: text,
  mappingStatus: text,
};

export const Route = createFileRoute("/mapping")({
  validateSearch: z.object({
    ...tableSearch("sourceRecordId"),
    ...FILTERS,
    record: text,
    target: text,
    origin: text,
    playground: text,
  }),
  head: () => pageHead("Entity Mapping", "Review and establish verified cross-system mappings."),
  component: () => (
    <RequirePermission permission="mapping.view">
      <MappingPage />
    </RequirePermission>
  ),
});

const TABS: { value: keyof StatusCounts | "PENDING"; label: string }[] = [
  { value: "ALL", label: "All" },
  { value: "PENDING", label: "Pending review" },
  { value: "UNMAPPED", label: "Unmapped" },
  { value: "SUGGESTED", label: "Suggested" },
  { value: "CONFLICT", label: "Conflict" },
  { value: "VERIFIED", label: "Verified" },
];

function TargetCell({ view }: { view: SourceRecordView }) {
  const targets = view.linked ? [view.linked] : view.pending;
  if (targets.length === 0) return <span className="text-muted-foreground">None</span>;
  return (
    <ul className="space-y-0.5">
      {targets.map(({ mapping, entity }) => (
        <li key={mapping.id}>
          {entity.entity.displayName}{" "}
          <span className="font-mono text-xs text-muted-foreground">
            {entity.masterReference ?? entity.entity.displayId}
          </span>
        </li>
      ))}
    </ul>
  );
}

function evidenceText(view: SourceRecordView): string {
  if (view.mappingStatus === "CONFLICT") return EVIDENCE_LABELS.CONFLICTING;
  const mapping = (view.linked ?? view.pending[0])?.mapping;
  if (!mapping) return "None";
  if (mapping.matchingMethod === "MANUAL_SELECTION") return "Manual selection";
  return EVIDENCE_LABELS[mapping.matchingEvidence.label];
}

function actionLabel(view: SourceRecordView, canReview: boolean, canMap: boolean): string {
  if (view.nativeMasterEntityId) return "View";
  if (view.mappingStatus === "VERIFIED") return "View";
  if (view.mappingStatus === "UNMAPPED") return canMap ? "Map" : "View";
  return canReview ? "Review" : "View";
}

function MappingPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { apply, snapshot } = useSimulation();
  const { can } = usePermissions();
  const options = useFilterOptions();
  const target = useApi(
    ["mapping-target", search.target],
    (s) => s.entityRegistry.getEntity(search.target),
    { enabled: Boolean(search.target) },
  );
  const entityType = search.target ? (target.data?.entityType.code ?? "") : search.entityType;
  const update = (change: Partial<typeof search>) =>
    void navigate({
      to: ".",
      search: (prev) => ({ ...prev, page: 1, ...change }),
      replace: true,
    });
  const query = useApi(
    ["mappings", { ...search, record: "", entityType }],
    (s) =>
      s.entityMapping.listMappings({
        search: search.q,
        page: search.page,
        sort: search.sort,
        direction: toDirection(search.direction),
        application: search.application,
        instanceId: search.instance,
        namespace: search.namespace,
        entityType,
        mappingStatus: search.mappingStatus,
      }),
    { keepPrevious: true, enabled: !search.target || Boolean(target.data) },
  );
  const refresh = useCommand((s, _: void) => s.entityMapping.refreshSuggestions(), {
    success: (r) =>
      `${r.checked} unmapped records checked: ${r.suggested} new suggestions, ${r.conflicts} conflicts, ${r.suppressed} previously rejected`,
  });
  const active = search.mappingStatus || "ALL";
  const filtered = Boolean(
    search.q ||
    search.application ||
    search.instance ||
    search.namespace ||
    (!search.target && search.entityType) ||
    search.mappingStatus,
  );
  const open = (record: string) =>
    void navigate({ to: ".", search: (prev) => ({ ...prev, record, origin: "" }) });

  const columns: Column<SourceRecordView>[] = [
    {
      header: "Source Record ID",
      sort: "sourceRecordId",
      cell: (v) => <Mono>{v.record.sourceRecordId}</Mono>,
    },
    {
      header: "Source Name",
      sort: "sourceDisplayName",
      cell: (v) => (
        <>
          <span className="block">{v.record.sourceDisplayName}</span>
          <span className="block text-xs text-muted-foreground">{v.instance.instanceName}</span>
        </>
      ),
    },
    { header: "Suggested / Verified Entity", cell: (v) => <TargetCell view={v} /> },
    {
      header: "Matching Evidence",
      cell: (v) => (v.nativeMasterEntityId ? "Native Master Reference" : evidenceText(v)),
    },
    {
      header: "Mapping Status",
      sort: "mappingStatus",
      cell: (v) => <StatusBadge status={v.mappingStatus} />,
    },
    {
      header: "Last Reviewed",
      sort: "lastReviewedAt",
      className: "whitespace-nowrap",
      cell: (v) => (v.lastReviewedAt ? formatDateTime(v.lastReviewedAt) : "Not reviewed"),
    },
    {
      header: "Action",
      cell: (v) => {
        const label = actionLabel(v, can("mapping.review"), can("mapping.manual"));
        return (
          <Button
            variant={label === "Review" ? "default" : "outline"}
            size="sm"
            onClick={() => open(v.record.id)}
            aria-label={`${label} ${v.record.sourceRecordId} ${v.record.sourceDisplayName}`}
          >
            {label}
          </Button>
        );
      },
    },
  ];

  return (
    <>
      <PageHeader
        section="Entity Management"
        title="Entity Mapping"
        description="Link source records to one verified business identity."
        actions={
          can("mapping.review") && (
            <Button
              variant="outline"
              size="sm"
              disabled={refresh.isPending}
              onClick={() => refresh.mutate()}
            >
              <RefreshCw className={cn(refresh.isPending && "animate-spin")} aria-hidden />
              Check unmapped records
            </Button>
          )
        }
      />
      {["financial", "workforce"].includes(search.playground) && (
        <Panel className="mb-3 p-3">
          <p className="mb-2 text-xs">
            Operational mapping changes use the existing Tenant Administrator permissions, not
            developer playground access.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              await apply((s) => s.switchContext({ userId: "user-developer" }));
              await navigate({
                to: "/integration-playground",
                search: {
                  tenant: snapshot.state.tenantId,
                  asOf: snapshot.state.now,
                  tab: search.playground,
                },
              });
            }}
          >
            Return to Integration Playground as Internal Developer
          </Button>
        </Panel>
      )}
      {search.target && (
        <Panel className="mb-3 p-3">
          <p className="text-sm">
            Link Source Record: locate a compatible permitted record below. The selected entity
            remains the proposed target; linking requires explicit confirmation.
          </p>
        </Panel>
      )}
      <InlineError error={refresh.error} />
      <InlineError error={target.error} />
      <Panel className="mb-3 p-3">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <SearchField
            value={search.q}
            onChange={(q) => update({ q })}
            placeholder="ID, name or entity"
          />
          <FilterSelect
            label="Source application"
            value={search.application}
            options={options.applications}
            onChange={(application) => update({ application, instance: "", namespace: "" })}
          />
          <FilterSelect
            label="Source instance"
            value={search.instance}
            options={options.instancesFor(search.application)}
            onChange={(instance) => update({ instance, namespace: "" })}
          />
          <FilterSelect
            label="Source namespace"
            value={search.namespace}
            options={options.namespacesFor(search.instance)}
            onChange={(namespace) => update({ namespace })}
          />
          <FilterSelect
            label="Target entity type"
            value={entityType}
            disabled={Boolean(search.target)}
            options={options.entityTypes}
            onChange={(entityType) => update({ entityType })}
          />
          <ClearFilters
            active={filtered}
            onClear={() =>
              void navigate({
                to: ".",
                search: (prev) => ({
                  ...prev,
                  q: "",
                  page: 1,
                  application: "",
                  instance: "",
                  namespace: "",
                  mappingStatus: "",
                  entityType: prev.target ? entityType : "",
                }),
                replace: true,
              })
            }
          />
        </div>
      </Panel>
      <Panel>
        <div
          role="group"
          aria-label="Mapping status"
          className="flex gap-1 overflow-x-auto border-b border-border px-2"
        >
          {TABS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={active === value}
              onClick={() => update({ mappingStatus: value === "ALL" ? "" : value })}
              className={cn(
                "-mb-px flex cursor-pointer items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent px-3 py-2.5 text-[13px] text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                active === value && "border-primary font-medium text-foreground",
              )}
            >
              {label}
              <span className="rounded-sm bg-neutral-soft px-1.5 text-xs tabular-nums">
                {value === "PENDING"
                  ? query.data
                    ? query.data.counts.SUGGESTED + query.data.counts.CONFLICT
                    : "–"
                  : (query.data?.counts[value] ?? "–")}
              </span>
            </button>
          ))}
        </div>
        <DataTable
          label="Entity mappings"
          columns={columns}
          query={query}
          rowKey={(v) => v.record.id}
          state={search}
          onStateChange={update}
          emptyTitle="No records match these filters"
          emptyText="Change or clear the filters to see more records."
        />
      </Panel>
      {search.record && (!search.target || target.data) && (
        <ReviewDrawer
          key={`${search.record}:${search.origin}:${search.target}`}
          sourceRecordId={search.record}
          proposedEntityId={search.target || undefined}
          originatingEntityId={search.origin || undefined}
          onClose={() => open("")}
        />
      )}
    </>
  );
}
