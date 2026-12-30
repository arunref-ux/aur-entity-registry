import { useState } from "react";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { SourceRecordView } from "@/contracts/services";
import { useApi, usePermissions } from "@/hooks/use-api";
import { cn } from "@/lib/utils";
import { Comparison } from "./comparison";
import { ManualForm, ReadOnlyFooter, SuggestionForm, VerifiedForm } from "./decision-forms";
import { EntityPicker } from "./entity-picker";
import { MappingHistoryList } from "./mapping-history-list";

export function ReviewDrawer({
  sourceRecordId,
  onClose,
}: {
  sourceRecordId: string;
  onClose: () => void;
}) {
  const query = useApi(["source-record", sourceRecordId], (s) =>
    s.connectorRegistry.getSourceRecord(sourceRecordId),
  );
  const view = query.data?.view;
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 overflow-y-auto bg-background p-0 sm:max-w-3xl">
        <div className="border-b border-border bg-card px-5 py-4 pr-12">
          <SheetTitle className="flex flex-wrap items-center gap-2 text-base">
            {view ? (
              <>
                <span className="font-mono">{view.record.sourceRecordId}</span>
                {view.record.sourceDisplayName}
                <StatusBadge status={view.mappingStatus} />
              </>
            ) : (
              "Review mapping"
            )}
          </SheetTitle>
          <SheetDescription className="text-xs">
            {view ? view.instance.instanceName : "Loading the source record"}
          </SheetDescription>
        </div>
        <div className="flex-1 p-5">
          {query.error ? (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          ) : view ? (
            <ReviewBody source={view} onClose={onClose} />
          ) : (
            <LoadingState />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function ReviewBody({ source, onClose }: { source: SourceRecordView; onClose: () => void }) {
  const { can } = usePermissions();
  const suggestedId =
    source.linked?.entity.entity.id ?? source.pending[0]?.entity.entity.id ?? null;
  const [chosen, setChosen] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const selectedId = chosen ?? suggestedId;

  if (searching)
    return (
      <EntityPicker
        source={source}
        onBack={() => setSearching(false)}
        onSelect={(id) => {
          setChosen(id);
          setSearching(false);
        }}
      />
    );
  if (!selectedId)
    return (
      <div className="space-y-5">
        <div className="rounded-md border border-border bg-card">
          <EmptyState title="No entity is suggested for this record">
            {can("mapping.manual")
              ? "Search the registry to establish a mapping yourself."
              : "A mapping reviewer can establish one."}
          </EmptyState>
        </div>
        <MappingHistoryList source={source} />
        {can("mapping.manual") ? (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => setSearching(true)}>Search Entities</Button>
          </div>
        ) : (
          <ReadOnlyFooter onCancel={onClose} />
        )}
      </div>
    );
  return (
    <SelectedTarget
      key={selectedId}
      source={source}
      entityId={selectedId}
      onChoose={setChosen}
      onSearch={() => setSearching(true)}
      onClose={onClose}
    />
  );
}

function SelectedTarget({
  source,
  entityId,
  onChoose,
  onSearch,
  onClose,
}: {
  source: SourceRecordView;
  entityId: string;
  onChoose: (id: string) => void;
  onSearch: () => void;
  onClose: () => void;
}) {
  const comparison = useApi(["compare", source.record.id, entityId], (s) =>
    s.entityMapping.compare(source.record.id, entityId),
  );
  const candidate = source.pending.find((p) => p.entity.entity.id === entityId);
  const linked = source.linked?.entity.entity.id === entityId ? source.linked : null;
  const form = { source, onSearch, onDone: onClose, onCancel: onClose };
  return (
    <div className="space-y-5">
      {source.pending.length > 1 && (
        <div role="group" aria-label="Candidates" className="flex flex-wrap gap-2">
          {source.pending.map(({ entity }) => {
            const active = entity.entity.id === entityId;
            return (
              <button
                key={entity.entity.id}
                type="button"
                aria-pressed={active}
                onClick={() => onChoose(entity.entity.id)}
                className={cn(
                  "cursor-pointer rounded-md border border-border bg-card px-3 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-ring",
                  active && "border-primary bg-accent",
                )}
              >
                <span className="block font-medium">{entity.entity.displayName}</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {entity.masterReference ?? entity.entity.displayId}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {comparison.error ? (
        <ErrorState error={comparison.error} onRetry={() => void comparison.refetch()} />
      ) : !comparison.data ? (
        <LoadingState label="Comparing records" />
      ) : (
        <>
          <Comparison
            data={comparison.data}
            storedEvidence={candidate?.mapping.matchingEvidence ?? null}
          />
          {candidate ? (
            <SuggestionForm {...form} candidate={candidate} />
          ) : linked ? (
            <VerifiedForm {...form} linked={linked} />
          ) : (
            <ManualForm {...form} target={comparison.data.target} />
          )}
        </>
      )}
      <MappingHistoryList source={source} />
    </div>
  );
}
