import { useState } from "react";
import { DateTimeField } from "@/components/common/fields";
import { InlineError } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { Button } from "@/components/ui/button";
import type { SourceRecordView } from "@/contracts/services";
import { fromLocalInput, toLocalInput } from "@/domain/time";
import { useApi } from "@/hooks/use-api";
import { useSimulation } from "@/hooks/use-simulation";

/** Calls the same resolution operation other Aurumi applications will use. */
export function ResolutionCheck({ source }: { source: SourceRecordView }) {
  const { snapshot } = useSimulation();
  const [input, setInput] = useState(toLocalInput(snapshot.state.now));
  const [asOf, setAsOf] = useState(input);
  const { record, instance } = source;
  const query = useApi(["resolve", record.id, asOf], (s) =>
    s.entityRegistry.resolve({
      sourceInstanceId: instance.id,
      sourceObjectType: record.sourceObjectType,
      sourceRecordIds: [record.sourceRecordId],
      namespace: record.namespace,
      asOf: fromLocalInput(asOf),
    }),
  );
  const result = query.data?.results[0];
  return (
    <section
      aria-label="Identity resolution"
      className="rounded-md border border-border bg-card p-4"
    >
      <h3 className="text-sm font-semibold">Identity resolution</h3>
      <p className="mb-3 text-xs text-muted-foreground">
        What another application receives when it resolves this record. Suggestions are never
        returned as an identity.
      </p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (input) setAsOf(input);
        }}
      >
        <DateTimeField label="As of" value={input} onChange={setInput} />
        <Button type="submit" variant="outline">
          Resolve
        </Button>
      </form>
      <div className="mt-3 flex min-h-6 flex-wrap items-center gap-2 text-sm" role="status">
        {query.error ? (
          <InlineError error={query.error} />
        ) : result ? (
          <>
            <span className="font-medium">
              {result.resolutionStatus === "RESOLVED"
                ? `Resolved to ${result.entityId}`
                : "Unresolved"}
            </span>
            {result.mappingStatus && <StatusBadge status={result.mappingStatus} />}
          </>
        ) : (
          <span className="text-muted-foreground">Resolving…</span>
        )}
      </div>
    </section>
  );
}
