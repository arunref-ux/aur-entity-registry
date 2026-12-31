import { Link } from "@tanstack/react-router";
import { DetailList } from "@/components/common/page";
import { ErrorState, LoadingState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { FreshnessNotice } from "@/components/mapping/comparison";
import { MappingHistoryList } from "@/components/mapping/mapping-history-list";
import { ResolutionCheck } from "@/components/mapping/resolution-check";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { attributeLabel } from "@/domain/matching";
import { formatDateTime } from "@/domain/time";
import { useApi } from "@/hooks/use-api";

export function SourceDetailsDrawer({
  sourceRecordId,
  onClose,
}: {
  sourceRecordId: string;
  onClose: () => void;
}) {
  const query = useApi(["source-record", sourceRecordId], (s) =>
    s.connectorRegistry.getSourceRecord(sourceRecordId),
  );
  const data = query.data;
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto bg-background p-0 sm:max-w-xl">
        <div className="border-b border-border bg-card px-5 py-4 pr-12">
          <SheetTitle className="text-base">
            {data
              ? `${data.view.record.sourceRecordId} ${data.view.record.sourceDisplayName}`
              : "Source record"}
          </SheetTitle>
          <SheetDescription className="text-xs">
            Owned by the source application. Read-only here.
          </SheetDescription>
        </div>
        <div className="space-y-4 p-5">
          {query.error ? (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          ) : !data ? (
            <LoadingState />
          ) : (
            <>
              <section className="rounded-md border border-border bg-card p-4">
                <DetailList
                  items={[
                    { label: "Application", value: data.view.instance.applicationName },
                    { label: "Source instance", value: data.view.instance.instanceName },
                    { label: "Namespace", value: data.view.record.namespace },
                    { label: "Object type", value: data.view.record.sourceObjectType },
                    {
                      label: "Reference kind",
                      value: data.view.nativeMasterEntityId
                        ? "Native Master Reference"
                        : "External Identity Mapping",
                    },
                    {
                      label: "Source status",
                      value: <StatusBadge status={data.view.record.sourceStatus} />,
                    },
                    {
                      label: "Mapping status",
                      value: <StatusBadge status={data.view.mappingStatus} />,
                    },
                    {
                      label: "Last synchronised",
                      value: formatDateTime(data.view.record.lastSyncedAt),
                    },
                    ...Object.entries(data.attributes).map(([key, value]) => ({
                      label: attributeLabel(key),
                      value,
                    })),
                  ]}
                />
                <div className="mt-4">
                  <FreshnessNotice freshness={data.freshness} />
                </div>
              </section>
              <div className="flex flex-wrap gap-2">
                {data.view.linked && (
                  <Button asChild variant="outline" size="sm">
                    <Link
                      to="/entities/$entityId"
                      params={{ entityId: data.view.linked.entity.entity.id }}
                    >
                      View linked entity
                    </Link>
                  </Button>
                )}
                <Button asChild variant="outline" size="sm">
                  <Link
                    to="/mapping"
                    search={{ instance: data.view.instance.id, record: data.view.record.id }}
                  >
                    Open mapping
                  </Link>
                </Button>
              </div>
              <ResolutionCheck source={data.view} />
              <MappingHistoryList source={data.view} />
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
