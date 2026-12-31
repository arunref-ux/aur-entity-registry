import { createFileRoute, Link } from "@tanstack/react-router";
import { DetailList, PageHeader, Panel, RequirePermission } from "@/components/common/page";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/states";
import { EVENT_LABELS, METHOD_LABELS, StatusBadge } from "@/components/common/status-badge";
import { Button } from "@/components/ui/button";
import type { EntityMappingsView, EntityView } from "@/contracts/services";
import { formatDateTime } from "@/domain/time";
import { useApi, usePermissions } from "@/hooks/use-api";
import { pageHead } from "@/lib/search-params";

export const Route = createFileRoute("/entities/$entityId")({
  head: () => pageHead("Entity", "Identity summary, verified sources and mapping history."),
  component: () => (
    <RequirePermission permission="entity.view">
      <EntityPage />
    </RequirePermission>
  ),
});

function EntityPage() {
  const { entityId } = Route.useParams();
  const query = useApi(["entity", entityId], (s) => s.entityRegistry.getEntity(entityId));
  if (query.error)
    return (
      <Panel>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </Panel>
    );
  if (!query.data) return <LoadingState />;
  return <EntityDetails view={query.data} />;
}

function EntityDetails({ view }: { view: EntityView }) {
  const { can } = usePermissions();
  const { entity, entityType } = view;
  const mappings = useApi(["entity-mappings", entity.id], (s) =>
    s.entityRegistry.getEntityMappings(entity.id),
  );
  const master = entity.masterSourceReference;
  return (
    <>
      <PageHeader
        section="Entity Management"
        parent={<Link to="/entities">Entities</Link>}
        title={entity.displayName}
        description={`${entity.displayId} · ${entityType.displayName}`}
        actions={
          <>
            <StatusBadge status={entity.status} />
            <StatusBadge status={entity.verificationStatus} />
            {can("mapping.manual") &&
              (entity.status === "ACTIVE" || entity.status === "PROVISIONAL") && (
                <Button asChild variant="outline" size="sm">
                  <Link to="/mapping" search={{ target: entity.id, entityType: entityType.code }}>
                    Link Source Record
                  </Link>
                </Button>
              )}
          </>
        }
      />
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Identity summary">
          <DetailList
            className="p-4"
            items={[
              { label: "Entity ID", value: <span className="font-mono">{entity.displayId}</span> },
              { label: "Entity type", value: entityType.displayName },
              {
                label: "Originating source",
                value: view.originatingSourceName ?? "Registered manually",
              },
              { label: "Created by", value: entity.createdBy },
              { label: "Created", value: formatDateTime(entity.createdAt) },
              { label: "Last updated", value: formatDateTime(entity.updatedAt) },
              {
                label: "Internal ID",
                value: <span className="font-mono text-xs">{entity.id}</span>,
              },
              { label: "Version", value: entity.version },
            ]}
          />
        </Panel>
        <Panel title="Master source reference">
          {master && view.masterReference ? (
            <DetailList
              className="p-4"
              items={[
                { label: "Source", value: view.originatingSourceName },
                {
                  label: "Record ID",
                  value: <span className="font-mono">{master.sourceRecordId}</span>,
                },
                { label: "Object type", value: master.sourceObjectType },
                { label: "Source instance ID", value: master.sourceInstanceId },
              ]}
            />
          ) : (
            <EmptyState title="No master source reference">
              This identity can still be used by linked connectors.
            </EmptyState>
          )}
        </Panel>
        <Panel title="Verified source records">
          <SourceLinks
            query={mappings}
            pick="verified"
            empty="No source record is verified for this entity"
          />
        </Panel>
        <Panel title="Suggested source records">
          <p className="border-b border-border bg-warning-soft px-4 py-2 text-xs text-warning">
            Not verified. Suggestions are not used to identify this entity.
          </p>
          <SourceLinks query={mappings} pick="suggested" empty="No suggestions are waiting" />
        </Panel>
        {master && view.masterReference && <NativeReference entityId={entity.id} />}
        <EntityHistory entityId={entity.id} />
      </div>
    </>
  );
}

function SourceLinks({
  query,
  pick,
  empty,
}: {
  query: { data: EntityMappingsView | undefined; error: unknown; refetch: () => unknown };
  pick: "verified" | "suggested";
  empty: string;
}) {
  const { can } = usePermissions();
  if (query.error) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (!query.data) return <LoadingState />;
  const rows = query.data[pick];
  if (rows.length === 0) return <EmptyState title={empty} />;
  return (
    <ul className="divide-y divide-border">
      {rows.map(({ mapping, source }) => (
        <li key={mapping.id}>
          <Link
            to="/mapping"
            search={{
              instance: source.instance.id,
              record: source.record.id,
              origin: mapping.canonicalEntityId,
            }}
            className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-muted"
          >
            <span className="w-16 shrink-0 font-mono text-xs">{source.record.sourceRecordId}</span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{source.record.sourceDisplayName}</span>
              <span className="block text-xs text-muted-foreground">
                {source.instance.instanceName} · {METHOD_LABELS[mapping.matchingMethod]}
                {source.nativeMasterEntityId
                  ? " · Native Master Reference"
                  : " · External Identity Mapping"}
                {mapping.effectiveFrom && ` · from ${formatDateTime(mapping.effectiveFrom)}`}
                {mapping.effectiveUntil && ` until ${formatDateTime(mapping.effectiveUntil)}`}
              </span>
            </span>
            <StatusBadge status={mapping.mappingStatus} />
            <span className="text-xs text-primary">
              {source.nativeMasterEntityId
                ? "View Native Reference"
                : pick === "suggested" && can("mapping.review")
                  ? "Review Mapping"
                  : "View Mapping"}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function NativeReference({ entityId }: { entityId: string }) {
  const query = useApi(["native", entityId], (s) => s.entityRegistry.getNativeDetails(entityId));
  return (
    <Panel title="Related native application reference">
      {query.error ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : query.isPending ? (
        <LoadingState />
      ) : query.data ? (
        <div className="p-4">
          <p className="mb-3 text-xs text-muted-foreground">
            Read from {query.data.owningApplication}. Not stored in Entity Registry.
          </p>
          <DetailList items={query.data.details} />
        </div>
      ) : (
        <EmptyState title="No native reference" />
      )}
    </Panel>
  );
}

function EntityHistory({ entityId }: { entityId: string }) {
  const query = useApi(["entity-history", entityId], (s) =>
    s.audit.listHistory({ entityId, pageSize: 20 }),
  );
  return (
    <Panel title="Mapping history">
      {query.error ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : !query.data ? (
        <LoadingState />
      ) : query.data.items.length === 0 ? (
        <EmptyState title="No history yet" />
      ) : (
        <ol className="divide-y divide-border">
          {query.data.items.map((event) => (
            <li key={event.eventId}>
              <Link
                to="/history"
                search={{ entityId, event: event.eventId }}
                className="block px-4 py-2.5 text-sm hover:bg-muted"
              >
                <span className="block font-medium">
                  {EVENT_LABELS[event.eventType]}{" "}
                  <span className="font-mono text-xs font-normal">{event.sourceRecordId}</span>
                </span>
                <span className="block text-xs text-muted-foreground">
                  {formatDateTime(event.performedAt)} · {event.performedBy}
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
