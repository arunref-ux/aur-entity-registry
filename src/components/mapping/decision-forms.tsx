import { useState } from "react";
import { DateTimeField, ReasonField } from "@/components/common/fields";
import { InlineError } from "@/components/common/states";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { EntityView, MappingCandidate, SourceRecordView } from "@/contracts/services";
import type { MatchEvaluation } from "@/domain/matching";
import { fromLocalInput, toLocalInput } from "@/domain/time";
import { useCommand, usePermissions } from "@/hooks/use-api";
import { useSimulation } from "@/hooks/use-simulation";

interface FormProps {
  source: SourceRecordView;
  onSearch: () => void;
  onDone: () => void;
  onCancel: () => void;
  evaluation: MatchEvaluation;
  evidenceAvailable: boolean;
}

const buttonRow = "flex flex-wrap justify-end gap-2";

/** Confirm or reject a system suggestion. */
export function SuggestionForm({
  source,
  candidate,
  onSearch,
  onDone,
  onCancel,
  evaluation,
  evidenceAvailable,
}: FormProps & { candidate: MappingCandidate }) {
  const { can } = usePermissions();
  const { snapshot } = useSimulation();
  const initialFrom = toLocalInput(snapshot.state.now);
  const [reason, setReason] = useState("");
  const [from, setFrom] = useState(initialFrom);
  const { mapping, entity } = candidate;
  const weak =
    source.mappingStatus === "CONFLICT" ||
    ["SIMILAR_NAME", "CONFLICTING", "NONE"].includes(evaluation.label);
  const revision = { mappingId: mapping.id, expectedRevision: mapping.revision };
  const confirm = useCommand(
    (s, _: void) =>
      s.entityMapping.confirm({
        ...revision,
        reason,
        reviewedFingerprint: evaluation.fingerprint,
        effectiveFrom: from === initialFrom ? undefined : fromLocalInput(from),
      }),
    { success: "Mapping confirmed", onSuccess: onDone },
  );
  const reject = useCommand((s, _: void) => s.entityMapping.reject({ ...revision, reason }), {
    success: "Suggestion rejected",
    onSuccess: onDone,
  });
  const busy = confirm.isPending || reject.isPending;
  if (!can("mapping.review")) return <ReadOnlyFooter onCancel={onCancel} />;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        reject.reset();
        confirm.mutate();
      }}
    >
      <div className="grid gap-4 md:grid-cols-[1fr_auto]">
        <ReasonField
          value={reason}
          onChange={setReason}
          required={weak}
          hint={
            weak
              ? "The evidence does not settle this on its own, so record how you verified it."
              : "Required if you reject the suggestion."
          }
        />
        <DateTimeField label="Effective from" value={from} onChange={setFrom} />
      </div>
      <InlineError error={confirm.error ?? reject.error} />
      <div className={buttonRow}>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        {can("mapping.manual") && (
          <Button type="button" variant="outline" onClick={onSearch}>
            Search Other Entity
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={busy || !reason.trim()}
          title={reason.trim() ? undefined : "Enter a reason to reject"}
          onClick={() => {
            confirm.reset();
            reject.mutate();
          }}
        >
          Reject Suggestion
        </Button>
        <Button
          type="submit"
          disabled={busy || !evidenceAvailable || !from || (weak && !reason.trim())}
          aria-label={`Confirm Mapping to ${entity.entity.displayId}`}
        >
          Confirm Mapping
        </Button>
      </div>
    </form>
  );
}

/** Map to an entity the reviewer picked, replacing a verified target when there is one. */
export function ManualForm({
  source,
  target,
  onSearch,
  onDone,
  onCancel,
  evaluation,
  evidenceAvailable,
}: FormProps & { target: EntityView }) {
  const { snapshot } = useSimulation();
  const initialFrom = toLocalInput(snapshot.state.now);
  const [reason, setReason] = useState("");
  const [from, setFrom] = useState(initialFrom);
  const [asking, setAsking] = useState(false);
  const replacing = source.linked;
  const establish = useCommand(
    (s, _: void) =>
      s.entityMapping.establishManual({
        sourceRecordId: source.record.id,
        entityId: target.entity.id,
        reason,
        reviewedFingerprint: evaluation.fingerprint,
        concurrencyToken: source.concurrencyToken,
        replaceVerified: replacing !== null,
        effectiveFrom: from === initialFrom ? undefined : fromLocalInput(from),
      }),
    { success: replacing ? "Verified mapping replaced" : "Mapping established", onSuccess: onDone },
  );
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (replacing) setAsking(true);
        else establish.mutate();
      }}
    >
      {replacing && (
        <p className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
          This record is currently verified as {replacing.entity.entity.displayName} (
          {replacing.entity.entity.displayId}). Continuing will end that mapping.
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-[1fr_auto]">
        <ReasonField value={reason} onChange={setReason} required />
        <DateTimeField label="Effective from" value={from} onChange={setFrom} />
      </div>
      <InlineError error={establish.error} />
      <div className={buttonRow}>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" variant="outline" onClick={onSearch}>
          Search Other Entity
        </Button>
        <Button
          type="submit"
          disabled={establish.isPending || !evidenceAvailable || !reason.trim() || !from}
        >
          {replacing ? "Replace Mapping" : "Establish Mapping"}
        </Button>
      </div>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace the verified mapping?</AlertDialogTitle>
            <AlertDialogDescription>
              {source.record.sourceRecordId} will resolve to {target.entity.displayName} (
              {target.entity.displayId}). The previous mapping stays in history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep current mapping</AlertDialogCancel>
            <AlertDialogAction onClick={() => establish.mutate()}>
              Replace mapping
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}

/** Actions on a verified mapping: correct it or end it. */
export function VerifiedForm({
  source,
  linked,
  onSearch,
  onDone,
  onCancel,
}: FormProps & { linked: MappingCandidate }) {
  const { can } = usePermissions();
  const { snapshot } = useSimulation();
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [until, setUntil] = useState(toLocalInput(snapshot.state.now));
  const deactivate = useCommand(
    (s, _: void) =>
      s.entityMapping.deactivate({
        mappingId: linked.mapping.id,
        expectedRevision: linked.mapping.revision,
        effectiveUntil: fromLocalInput(until),
        reason,
      }),
    { success: "Mapping end date saved", onSuccess: onDone },
  );
  if (!open)
    return (
      <div className={buttonRow}>
        <Button variant="ghost" onClick={onCancel}>
          Close
        </Button>
        {can("mapping.correct") && (
          <Button variant="outline" onClick={onSearch}>
            Change Target Entity
          </Button>
        )}
        {can("mapping.deactivate") && (
          <Button variant="outline" onClick={() => setOpen(true)}>
            Deactivate Mapping
          </Button>
        )}
      </div>
    );
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setAsking(true);
      }}
    >
      <div className="grid gap-4 md:grid-cols-[1fr_auto]">
        <ReasonField
          value={reason}
          onChange={setReason}
          required
          hint="The mapping stops applying at the effective date. Earlier dates still resolve to it."
        />
        <DateTimeField label="Effective date" value={until} onChange={setUntil} />
      </div>
      <InlineError error={deactivate.error} />
      <div className={buttonRow}>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="destructive"
          disabled={deactivate.isPending || !reason.trim() || !until}
        >
          Deactivate Mapping
        </Button>
      </div>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate this mapping?</AlertDialogTitle>
            <AlertDialogDescription>
              {source.record.sourceRecordId} will no longer resolve to{" "}
              {linked.entity.entity.displayName} from the effective date. History is preserved.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep mapping</AlertDialogCancel>
            <AlertDialogAction onClick={() => deactivate.mutate()}>Deactivate</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}

export function ReadOnlyFooter({ onCancel }: { onCancel: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="text-xs text-muted-foreground">You have read-only access to this mapping.</p>
      <Button variant="outline" onClick={onCancel}>
        Close
      </Button>
    </div>
  );
}
