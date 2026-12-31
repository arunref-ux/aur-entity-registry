import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { PageHeader, Panel, RequirePermission } from "@/components/common/page";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/states";
import { EVENT_LABELS, StatusBadge, statusLabel } from "@/components/common/status-badge";
import type { DashboardSummary } from "@/contracts/services";
import type { OperationalStatus } from "@/domain/models";
import { formatDateTime } from "@/domain/time";
import { useApi } from "@/hooks/use-api";
import { pageHead } from "@/lib/search-params";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/")({
  head: () => pageHead("Dashboard", "Identity mapping coverage and records that need attention."),
  component: () => (
    <RequirePermission permission="dashboard.view">
      <DashboardPage />
    </RequirePermission>
  ),
});

function DashboardPage() {
  const query = useApi(["dashboard"], (s) => s.entityRegistry.getDashboardSummary());
  return (
    <>
      <PageHeader
        section="Overview"
        title="Dashboard"
        {...(query.data?.lastSuccessfulSync
          ? {
              description: `Last successful synchronisation ${formatDateTime(query.data.lastSuccessfulSync)} IST`,
            }
          : {})}
      />
      {query.error ? (
        <Panel>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Panel>
      ) : !query.data ? (
        <LoadingState />
      ) : (
        <Summary data={query.data} />
      )}
    </>
  );
}

const linkStyle =
  "block h-full px-4 py-3 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";

function Metric({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <>
      <span className="block text-xs text-muted-foreground">{label}</span>
      <span className="mt-1 block text-2xl font-semibold tabular-nums">{value}</span>
      {note && <span className="block text-xs text-muted-foreground">{note}</span>}
    </>
  );
}

const percent = (value: number | null) => (value === null ? "Not applicable" : `${value}%`);

const STATUS_BARS: { status: OperationalStatus; className: string }[] = [
  { status: "VERIFIED", className: "bg-chart-1" },
  { status: "SUGGESTED", className: "bg-chart-2" },
  { status: "CONFLICT", className: "bg-chart-3" },
  { status: "UNMAPPED", className: "bg-chart-4" },
];

function Summary({ data }: { data: DashboardSummary }) {
  return (
    <div className="space-y-4">
      <Panel>
        <ul className="grid grid-cols-2 divide-border md:grid-cols-4 xl:divide-x">
          <li>
            <Link
              to="/source-records"
              search={{ sourceStatus: "ACTIVE", sourceType: "EXTERNAL_CONNECTOR" }}
              className={linkStyle}
            >
              <Metric
                label="External Mapping Coverage"
                value={percent(data.coveragePercent)}
                note={
                  data.eligibleActive === 0
                    ? "No eligible active external records"
                    : `${data.verifiedActive} of ${data.eligibleActive} eligible active external records`
                }
              />
            </Link>
          </li>
          <li>
            <Link to="/entities" className={linkStyle}>
              <Metric label="Canonical entities" value={data.totalEntities} />
            </Link>
          </li>
          <li>
            <Link
              to="/source-records"
              search={{ connection: "CONNECTED", sort: "instance" }}
              className={linkStyle}
            >
              <Metric
                label="Connected instances"
                value={data.connectedInstances}
                note={`of ${data.totalInstances}`}
              />
            </Link>
          </li>
          {STATUS_BARS.map(({ status }) => (
            <li key={status}>
              <Link to="/mapping" search={{ mappingStatus: status }} className={linkStyle}>
                <Metric
                  label={
                    {
                      VERIFIED: "Verified mappings",
                      SUGGESTED: "Suggested mappings",
                      CONFLICT: "Mapping conflicts",
                      UNMAPPED: "Unmapped records",
                    }[status]
                  }
                  value={data.counts[status]}
                />
              </Link>
            </li>
          ))}
          <li>
            <Link
              to="/source-records"
              search={{ sourceStatus: "ACTIVE", mappingStatus: "VERIFIED" }}
              className={linkStyle}
            >
              <Metric
                label="Overall registered records"
                value={data.counts.ALL}
                note={`${data.activeRecords} active records`}
              />
            </Link>
          </li>
        </ul>
      </Panel>

      <div className="grid gap-4 2xl:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
        <Panel title="Mapping health by source">
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="bg-muted/60 text-xs text-muted-foreground">
                <tr>
                  {[
                    "Source instance",
                    "Connection",
                    "Coverage",
                    "Suggested",
                    "Conflict",
                    "Unmapped",
                    "Last sync",
                  ].map((h) => (
                    <th
                      key={h}
                      scope="col"
                      className="whitespace-nowrap px-4 py-2 text-left font-medium"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.instances.map((row) => (
                  <tr key={row.instance.id} className="border-t border-border">
                    <th scope="row" className="px-4 py-2 text-left font-medium">
                      <Link
                        to="/mapping"
                        search={{ instance: row.instance.id }}
                        className="text-primary underline-offset-2 hover:underline"
                      >
                        {row.instance.instanceName}
                      </Link>
                    </th>
                    <td className="px-4 py-2">
                      <StatusBadge status={row.instance.connectionStatus} />
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-1.5 w-20 overflow-hidden rounded-full bg-neutral-soft"
                          aria-hidden
                        >
                          <span
                            className="block h-full bg-chart-1"
                            style={{ width: `${row.coveragePercent ?? 0}%` }}
                          />
                        </span>
                        <span className="whitespace-nowrap tabular-nums">
                          {percent(row.coveragePercent)}
                        </span>
                      </div>
                    </td>
                    {(["SUGGESTED", "CONFLICT", "UNMAPPED"] as const).map((status) => (
                      <td key={status} className="px-4 py-2 tabular-nums">
                        <Link
                          to="/mapping"
                          search={{ instance: row.instance.id, mappingStatus: status }}
                          aria-label={`${row.counts[status]} ${statusLabel(status)} in ${row.instance.instanceName}`}
                          className="underline-offset-2 hover:underline"
                        >
                          {row.counts[status]}
                        </Link>
                      </td>
                    ))}
                    <td className="whitespace-nowrap px-4 py-2 text-muted-foreground">
                      {formatDateTime(row.instance.lastSuccessfulSync)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Mapping status distribution">
          <div className="p-4">
            <div className="flex h-3 overflow-hidden rounded-sm" aria-hidden>
              {STATUS_BARS.map(({ status, className }) => (
                <span
                  key={status}
                  className={className}
                  style={{
                    width: `${(data.counts[status] / Math.max(1, data.counts.ALL)) * 100}%`,
                  }}
                />
              ))}
            </div>
            <ul className="mt-3 divide-y divide-border text-sm">
              {STATUS_BARS.map(({ status, className }) => (
                <li key={status}>
                  <Link
                    to="/mapping"
                    search={{ mappingStatus: status }}
                    className="flex items-center gap-2 py-2 hover:underline"
                  >
                    <span className={cn("size-2.5 rounded-xs", className)} aria-hidden />
                    {statusLabel(status)}
                    <span className="ml-auto tabular-nums">{data.counts[status]}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </Panel>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel
          title="Records requiring attention"
          actions={
            <Link to="/mapping" className="text-xs text-primary hover:underline">
              View all
            </Link>
          }
        >
          {data.attention.length === 0 ? (
            <EmptyState title="Every active record is verified" />
          ) : (
            <ul className="divide-y divide-border">
              {data.attention.map((view) => (
                <li key={view.record.id}>
                  <Link
                    to="/mapping"
                    search={{ mappingStatus: view.mappingStatus, record: view.record.id }}
                    className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-muted"
                  >
                    <span className="w-16 shrink-0 font-mono text-xs">
                      {view.record.sourceRecordId}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {view.record.sourceDisplayName}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {view.instance.instanceName}
                      </span>
                    </span>
                    <StatusBadge status={view.mappingStatus} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel
          title="Recent mapping changes"
          actions={
            <Link to="/history" className="text-xs text-primary hover:underline">
              View history
            </Link>
          }
        >
          {data.recentChanges.length === 0 ? (
            <EmptyState title="No mapping changes yet" />
          ) : (
            <ul className="divide-y divide-border">
              {data.recentChanges.map((event) => (
                <li key={event.eventId}>
                  <Link
                    to="/history"
                    search={{ event: event.eventId }}
                    className="block px-4 py-2.5 text-sm hover:bg-muted"
                  >
                    <span className="flex justify-between gap-3">
                      <span className="font-medium">{EVENT_LABELS[event.eventType]}</span>
                      <span className="whitespace-nowrap text-xs text-muted-foreground">
                        {formatDateTime(event.performedAt)}
                      </span>
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {event.sourceRecordId} {event.sourceDisplayName} to {event.entityName} (
                      {event.entityDisplayId}) by {event.performedBy}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
