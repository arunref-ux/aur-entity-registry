import { useId, useState } from "react";
import { ReasonField } from "@/components/common/fields";
import { FilterSelect, SearchField } from "@/components/common/filters";
import { EmptyState, ErrorState, InlineError, LoadingState } from "@/components/common/states";
import { EVIDENCE_LABELS, StatusBadge } from "@/components/common/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { SourceRecordView } from "@/contracts/services";
import { useApi, useCommand, usePermissions } from "@/hooks/use-api";

export function EntityPicker({
  source,
  onSelect,
  onBack,
}: {
  source: SourceRecordView;
  onSelect: (entityId: string) => void;
  onBack: () => void;
}) {
  const { can } = usePermissions();
  const [search, setSearch] = useState("");
  const [entityType, setEntityType] = useState("");
  const [registering, setRegistering] = useState(false);
  const query = useApi(
    ["targets", source.record.id, search, entityType],
    (s) => s.entityMapping.searchTargets({ sourceRecordId: source.record.id, search, entityType }),
    { keepPrevious: true },
  );
  if (registering)
    return (
      <ProvisionalForm
        source={source}
        onCancel={() => setRegistering(false)}
        onRegistered={onSelect}
      />
    );
  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold">Search other entity</h3>
        <p className="text-xs text-muted-foreground">
          Only entities in this tenant that are compatible with {source.record.sourceObjectType}{" "}
          records are listed.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <SearchField
          label="Search entities"
          value={search}
          onChange={setSearch}
          placeholder="Name, entity ID or native ID"
        />
        <FilterSelect
          label="Entity type"
          value={entityType}
          onChange={setEntityType}
          options={source.compatibleTypes.map((t) => ({ value: t, label: t }))}
        />
      </div>
      <div className="max-h-96 overflow-y-auto rounded-md border border-border bg-card">
        {query.error ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : !query.data ? (
          <LoadingState />
        ) : query.data.length === 0 ? (
          <EmptyState title="No compatible entity found">
            Try another name or register a provisional entity.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {query.data.map(({ entity, native, evaluation }) => {
              const context = native?.details
                .filter((d) =>
                  [
                    "Department",
                    "Job profile",
                    "Affiliated organisation",
                    "City",
                    "Organisation",
                  ].includes(d.label),
                )
                .map((d) => d.value)
                .join(" · ");
              return (
                <li key={entity.entity.id} className="flex items-center gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {entity.entity.displayName}
                      {entity.entity.status !== "ACTIVE" && (
                        <StatusBadge status={entity.entity.status} />
                      )}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      <span className="font-mono">
                        {entity.entity.displayId}
                        {entity.masterReference && ` · ${entity.masterReference}`}
                      </span>
                      {context && ` · ${context}`}
                    </p>
                  </div>
                  <span className="hidden text-xs text-muted-foreground sm:block">
                    {EVIDENCE_LABELS[evaluation.label]}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onSelect(entity.entity.id)}
                    aria-label={`Compare with ${entity.entity.displayName} ${entity.masterReference ?? entity.entity.displayId}`}
                  >
                    Compare
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap justify-between gap-2">
        <Button variant="ghost" onClick={onBack}>
          Back
        </Button>
        {can("entity.register") && (
          <Button variant="outline" onClick={() => setRegistering(true)}>
            Register Provisional Entity
          </Button>
        )}
      </div>
    </div>
  );
}

export function ProvisionalForm({
  source,
  onCancel,
  onRegistered,
}: {
  source: SourceRecordView;
  onCancel: () => void;
  onRegistered: (entityId: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState(source.record.sourceDisplayName);
  const [reason, setReason] = useState("");
  const [type, setType] = useState(source.compatibleTypes[0] ?? "");
  const register = useCommand(
    (s, _: void) =>
      s.entityRegistry.registerProvisional({
        entityTypeCode: type,
        displayName: name,
        reason,
        sourceRecordId: source.record.id,
      }),
    {
      success: (view) => `${view.entity.displayId} registered as provisional`,
      onSuccess: (view) => onRegistered(view.entity.id),
    },
  );
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        register.mutate();
      }}
    >
      <div>
        <h3 className="text-sm font-semibold">Register provisional entity</h3>
        <p className="text-xs text-muted-foreground">
          Creates a registry identity only. No team member, business contact or user account is
          created.
        </p>
      </div>
      <div>
        <label htmlFor={id} className="mb-1 block text-sm font-medium">
          Entity name
        </label>
        <Input
          id={id}
          value={name}
          onChange={(e) => setName(e.target.value)}
          minLength={2}
          maxLength={120}
          required
          className="bg-card"
        />
      </div>
      {source.compatibleTypes.length > 1 ? (
        <FilterSelect
          label="Entity type"
          value={type}
          onChange={setType}
          options={source.compatibleTypes.map((t) => ({ value: t, label: t }))}
        />
      ) : (
        <p className="text-sm">
          Entity type: <span className="font-mono text-xs">{type}</span>
        </p>
      )}
      <ReasonField value={reason} onChange={setReason} required />
      <InlineError error={register.error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Back
        </Button>
        <Button type="submit" disabled={register.isPending || !reason.trim()}>
          Register entity
        </Button>
      </div>
    </form>
  );
}
