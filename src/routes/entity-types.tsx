import { createFileRoute } from "@tanstack/react-router";
import { DetailList, PageHeader, Panel, RequirePermission } from "@/components/common/page";
import { ErrorState, LoadingState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { useApi } from "@/hooks/use-api";
import { pageHead } from "@/lib/search-params";

export const Route = createFileRoute("/entity-types")({
  head: () => pageHead("Entity Types", "Reference catalogue of supported entity types."),
  component: () => (
    <RequirePermission permission="entityType.view">
      <EntityTypesPage />
    </RequirePermission>
  ),
});

function EntityTypesPage() {
  const query = useApi(["entity-types"], (s) => s.entityRegistry.listEntityTypes());
  return (
    <>
      <PageHeader
        section="Configuration"
        title="Entity Types"
        description="Read-only catalogue in Phase 1."
      />
      {query.error ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : !query.data ? (
        <LoadingState />
      ) : (
        <div className="space-y-4">
          {query.data.map((type) => (
            <Panel
              key={type.id}
              title={type.displayName}
              actions={<StatusBadge status={type.status} />}
            >
              <div className="grid gap-6 p-4 lg:grid-cols-2">
                <div>
                  <p className="mb-4 text-sm">{type.description}</p>
                  <DetailList
                    items={[
                      { label: "Code", value: <span className="font-mono">{type.code}</span> },
                      { label: "Schema version", value: type.schemaVersion },
                      { label: "Default owning application", value: type.defaultOwningApplication },
                      {
                        label: "Supported source objects",
                        value: (
                          <span className="font-mono text-xs">
                            {type.supportedSourceTypes.join(", ")}
                          </span>
                        ),
                      },
                    ]}
                  />
                </div>
                <div>
                  <h3 className="text-xs text-muted-foreground">Identity rules</h3>
                  <ul className="mt-1.5 list-disc space-y-1.5 pl-4 text-sm">
                    {type.identityRules.map((rule) => (
                      <li key={rule}>{rule}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </Panel>
          ))}
        </div>
      )}
    </>
  );
}
