import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { SourceRecordView } from "@/contracts/services";
import { useApi, usePermissions } from "@/hooks/use-api";
import { cn } from "@/lib/utils";
import { Comparison } from "./comparison";
import { ManualForm, ReadOnlyFooter, SuggestionForm, VerifiedForm } from "./decision-forms";
import { EntityPicker, ProvisionalForm } from "./entity-picker";
import { MappingHistoryList } from "./mapping-history-list";

export function ReviewDrawer({
  sourceRecordId,
  onClose,
  proposedEntityId,
  originatingEntityId,
}: {
  sourceRecordId: string;
  onClose: () => void;
  proposedEntityId?: string | undefined;
  originatingEntityId?: string | undefined;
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
            <ReviewBody
              source={view}
              onClose={onClose}
              proposedEntityId={proposedEntityId}
              originatingEntityId={originatingEntityId}
              onRefresh={() => void query.refetch()}
            />
          ) : (
            <LoadingState />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function ReviewBody({
  source,
  onClose,
  proposedEntityId,
  originatingEntityId,
  onRefresh,
}: {
  source: SourceRecordView;
  onClose: () => void;
  proposedEntityId?: string | undefined;
  originatingEntityId?: string | undefined;
  onRefresh: () => void;
}) {
  const { can } = usePermissions();
  const suggestedId =
    source.linked?.entity.entity.id ?? source.pending[0]?.entity.entity.id ?? null;
  const [chosen, setChosen] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [registering, setRegistering] = useState(false);
  const requestedId = chosen ?? originatingEntityId ?? proposedEntityId ?? suggestedId;
  const unavailableOrigin = Boolean(
    originatingEntityId &&
    chosen === null &&
    requestedId !== source.linked?.entity.entity.id &&
    !source.pending.some((p) => p.entity.entity.id === requestedId),
  );
  const selectedId = unavailableOrigin ? null : requestedId;

  if (source.nativeMasterEntityId)
    return (
      <div className="space-y-5">
        <p className="rounded-md border border-border bg-card p-4 text-sm">
          Native Master Reference. This record is owned by its native application. Its authoritative
          association cannot be changed through external identity mapping.
        </p>
        <Link
          to="/entities/$entityId"
          params={{ entityId: source.nativeMasterEntityId }}
          className="text-sm text-primary hover:underline"
        >
          View authoritative identity for {source.record.sourceRecordId}
        </Link>
        <MappingHistoryList source={source} />
        <ReadOnlyFooter onCancel={onClose} />
      </div>
    );
  if (registering)
    return (
      <ProvisionalForm
        source={source}
        onCancel={() => setRegistering(false)}
        onRegistered={(id) => {
          setChosen(id);
          setRegistering(false);
        }}
      />
    );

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
  if (unavailableOrigin)
    return (
      <div className="space-y-5">
        <p role="alert" className="text-sm text-warning">
          The originating candidate is no longer available. Refresh or explicitly select a permitted
          candidate.
        </p>
        <Button variant="outline" onClick={onRefresh}>
          Refresh candidates
        </Button>
        <Candidates source={source} selectedId={null} onChoose={setChosen} />
        <MappingHistoryList source={source} />
        <ReadOnlyFooter onCancel={onClose} />
      </div>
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
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => setSearching(true)}>Search Existing Entities</Button>
            {can("entity.register") && (
              <Button variant="outline" onClick={() => setRegistering(true)}>
                Register Provisional Entity
              </Button>
            )}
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

function Candidates({
  source,
  selectedId,
  onChoose,
}: {
  source: SourceRecordView;
  selectedId: string | null;
  onChoose: (id: string) => void;
}) {
  return (
    <div role="group" aria-label="Candidates" className="flex flex-wrap gap-2">
      {source.pending.map(({ entity }) => {
        const active = entity.entity.id === selectedId;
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
  const { can } = usePermissions();
  const comparison = useApi(["compare", source.record.id, entityId], (s) =>
    s.entityMapping.compare(source.record.id, entityId),
  );
  const candidate = source.pending.find((p) => p.entity.entity.id === entityId);
  const linked = source.linked?.entity.entity.id === entityId ? source.linked : null;
  const form = { source, onSearch, onDone: onClose, onCancel: onClose };
  const evidenceAvailable =
    comparison.data?.sourceFreshness.mode === "LIVE" &&
    (!comparison.data.target.entity.masterSourceReference ||
      (comparison.data.targetNative !== null && comparison.data.targetNotice === null));
  return (
    <div className="space-y-5">
      {source.pending.length > 1 && (
        <Candidates source={source} selectedId={entityId} onChoose={onChoose} />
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
          {!evidenceAvailable && (
            <p role="status" className="text-sm text-warning">
              Current owner evidence is unavailable. Verification is blocked until both records can
              be read.
            </p>
          )}
          {candidate ? (
            <SuggestionForm
              key={comparison.data.evaluation.fingerprint}
              {...form}
              candidate={candidate}
              evaluation={comparison.data.evaluation}
              evidenceAvailable={evidenceAvailable}
            />
          ) : linked ? (
            <VerifiedForm
              {...form}
              linked={linked}
              evaluation={comparison.data.evaluation}
              evidenceAvailable={evidenceAvailable}
            />
          ) : can("mapping.manual") && (!source.linked || can("mapping.correct")) ? (
            <ManualForm
              key={comparison.data.evaluation.fingerprint}
              {...form}
              target={comparison.data.target}
              evaluation={comparison.data.evaluation}
              evidenceAvailable={evidenceAvailable}
            />
          ) : (
            <ReadOnlyFooter onCancel={onClose} />
          )}
        </>
      )}
      <MappingHistoryList source={source} />
    </div>
  );
}
