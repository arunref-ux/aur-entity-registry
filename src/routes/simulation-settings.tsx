import { createFileRoute } from "@tanstack/react-router";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { DateTimeField } from "@/components/common/fields";
import { PageHeader, Panel } from "@/components/common/page";
import { ErrorState, InlineError } from "@/components/common/states";
import { ContextSelectors } from "@/components/layout/simulation-switcher";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ApiError } from "@/contracts/api";
import type { OutageTarget, SimulationSettingsPatch } from "@/contracts/services";
import { fromLocalInput, toLocalInput } from "@/domain/time";
import { useCurrentUser, useSimulation } from "@/hooks/use-simulation";
import { pageHead } from "@/lib/search-params";

export const Route = createFileRoute("/simulation-settings")({
  head: () => pageHead("Simulation Settings", "Development controls for the simulated backend."),
  component: SimulationSettingsRoute,
});

/** Guarded without Access Control, whose outage is one of the settings on this page. */
function SimulationSettingsRoute() {
  const { canConfigureSimulation } = useCurrentUser();
  if (!canConfigureSimulation)
    return (
      <Panel>
        <ErrorState
          error={
            new ApiError(
              "ACCESS_DENIED",
              "Only the Aurumi Internal Developer persona can open simulation settings.",
            )
          }
        />
      </Panel>
    );
  return <SettingsPage />;
}

const OUTAGES: { key: OutageTarget; label: string; effect: string }[] = [
  {
    key: "ESSL",
    label: "eSSL service unavailable",
    effect:
      "Source details show cached data with its synchronisation time. Confirmation is blocked.",
  },
  {
    key: "TEAM_MANAGEMENT",
    label: "Team Management service unavailable",
    effect: "Team member details cannot be read and new mappings to team members are blocked.",
  },
  {
    key: "ACCESS_CONTROL",
    label: "Access Control service unavailable",
    effect: "Every protected operation is refused until the service is restored.",
  },
];

function SettingsPage() {
  const { snapshot, apply } = useSimulation();
  const { state } = snapshot;
  const id = useId();
  const [now, setNow] = useState(toLocalInput(state.now));
  const [latency, setLatency] = useState(String(state.latencyMs));
  const [docStudio, setDocStudio] = useState(state.docStudioUrl ?? "");
  const [error, setError] = useState<unknown>(null);

  const save = async (patch: SimulationSettingsPatch, message: string) => {
    setError(null);
    try {
      await apply((s) => s.updateSettings(patch));
      toast.success(message);
    } catch (cause) {
      setError(cause);
    }
  };
  const submit = (e: FormEvent, patch: SimulationSettingsPatch, message: string) => {
    e.preventDefault();
    void save(patch, message);
  };

  return (
    <>
      <PageHeader
        section="Internal"
        title="Simulation Settings"
        description="Development controls. None of these exist in production."
      />
      <InlineError error={error} />
      <div className="mt-3 grid items-start gap-4 xl:grid-cols-2">
        <Panel title="Tenant and user">
          <div className="p-4">
            <ContextSelectors />
          </div>
        </Panel>
        <Panel title="Date, latency and links">
          <div className="space-y-5 p-4">
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => submit(e, { now: fromLocalInput(now) }, "Simulation date saved")}
            >
              <DateTimeField label="Simulation date and time" value={now} onChange={setNow} />
              <Button type="submit" variant="outline" disabled={!now}>
                Save date
              </Button>
            </form>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => submit(e, { latencyMs: Number(latency) }, "Response latency saved")}
            >
              <div>
                <Label htmlFor={`${id}-latency`} className="mb-1 block">
                  Response latency (ms)
                </Label>
                <Input
                  id={`${id}-latency`}
                  type="number"
                  min={0}
                  max={10000}
                  required
                  value={latency}
                  onChange={(e) => setLatency(e.target.value)}
                  className="w-40 bg-card"
                />
              </div>
              <Button type="submit" variant="outline">
                Save latency
              </Button>
            </form>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) =>
                submit(e, { docStudioUrl: docStudio.trim() || null }, "Doc Studio link saved")
              }
            >
              <div className="min-w-60 flex-1">
                <Label htmlFor={`${id}-doc`} className="mb-1 block">
                  Doc Studio link
                </Label>
                <Input
                  id={`${id}-doc`}
                  type="url"
                  value={docStudio}
                  placeholder="Leave empty until a link exists"
                  onChange={(e) => setDocStudio(e.target.value)}
                  className="bg-card"
                />
              </div>
              <Button type="submit" variant="outline">
                Save link
              </Button>
            </form>
          </div>
        </Panel>
        <Panel title="Service outages">
          <ul className="divide-y divide-border">
            {OUTAGES.map(({ key, label, effect }) => (
              <li key={key} className="flex items-center gap-4 px-4 py-3">
                <div className="flex-1">
                  <Label htmlFor={`${id}-${key}`}>{label}</Label>
                  <p id={`${id}-${key}-effect`} className="mt-0.5 text-xs text-muted-foreground">
                    {effect}
                  </p>
                </div>
                <Switch
                  id={`${id}-${key}`}
                  aria-describedby={`${id}-${key}-effect`}
                  checked={state.outages[key]}
                  onCheckedChange={(on) =>
                    void save(
                      { outages: { ...state.outages, [key]: on } },
                      on ? "Outage started" : "Service restored",
                    )
                  }
                />
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Demo data">
          <div className="space-y-4 p-4 text-sm">
            <p>
              Saved in this browser with {snapshot.storage}, schema version {snapshot.schemaVersion}
              . Other browsers and devices do not see these changes.
            </p>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="destructive">Reset Demo Data</Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Reset all demo data?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Every mapping, provisional entity, history entry and setting returns to its
                    original state in both tenants. Your changes cannot be recovered.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep my changes</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={() =>
                      void apply((s) => s.resetDemoData()).then(
                        () => toast.success("Demo data restored"),
                        setError,
                      )
                    }
                  >
                    Reset data
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </Panel>
      </div>
    </>
  );
}
