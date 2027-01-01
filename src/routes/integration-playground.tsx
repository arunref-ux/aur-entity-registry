import { WorkforcePlayground } from "@/components/playground/workforce-playground";
import { Link, createFileRoute } from "@tanstack/react-router";
import { FlaskConical, Play, RotateCcw, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { PageHeader, Panel, RequirePermission } from "@/components/common/page";
import { InlineError, LoadingState } from "@/components/common/states";
import { IntelligenceResultView } from "@/components/playground/intelligence-result";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  FINANCIAL_QUESTIONS,
  calendarDate,
  type BusinessPersona,
  type IntelligenceInput,
  type IntelligenceResult,
  type PlaygroundCondition,
} from "@/domain/financial";
import { useApi } from "@/hooks/use-api";
import { useSimulation } from "@/hooks/use-simulation";
import { pageHead, text } from "@/lib/search-params";
const CONDITIONS: { value: PlaygroundCondition; label: string }[] = [
  { value: "NORMAL", label: "Normal operation" },
  { value: "TALLY", label: "Tally unavailable" },
  { value: "SHOPTALK", label: "ShopTalk unavailable" },
  { value: "DEALS", label: "Deals unavailable" },
  { value: "ENTITY_REGISTRY", label: "Entity Registry unavailable" },
  { value: "ACCESS_CONTROL", label: "Access Control unavailable" },
];
const PERSONAS: { value: BusinessPersona; label: string }[] = [
  { value: "BUSINESS_OWNER", label: "Business Owner" },
  { value: "ACCOUNTANT", label: "Accountant" },
  { value: "SALES_MANAGER", label: "Sales Manager" },
];
export const Route = createFileRoute("/integration-playground")({
  validateSearch: z.object({
    tab: z.string().optional(),
    tenant: text,
    persona: text,
    company: text,
    asOf: text,
    question: text,
    mode: text,
    condition: text,
  }),
  head: () =>
    pageHead(
      "Integration Playground",
      "Explore verified identity mappings and authorised financial and workforce intelligence using synthetic data.",
    ),
  component: PlaygroundRoute,
});
function PlaygroundRoute() {
  const search = Route.useSearch();
  const { snapshot } = useSimulation();
  return (
    <RequirePermission permission="playground.view">
      <nav aria-label="Intelligence tabs" className="mb-4 flex gap-2 border-b border-border pb-3">
        <Link
          to="/integration-playground"
          search={(prev) => ({
            ...prev,
            tab: "financial",
            persona: "",
            question: "",
            condition: "",
          })}
          className={`rounded px-3 py-2 text-sm font-medium ${search.tab !== "workforce" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
        >
          Financial Intelligence
        </Link>
        <Link
          to="/integration-playground"
          search={(prev) => ({
            ...prev,
            tab: "workforce",
            persona: "",
            question: "",
            condition: "",
          })}
          className={`rounded px-3 py-2 text-sm font-medium ${search.tab === "workforce" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
        >
          Workforce Intelligence
        </Link>
      </nav>
      {search.tab === "workforce" ? (
        <WorkforcePlayground key={`${snapshot.state.epoch}:${JSON.stringify(search)}`} />
      ) : (
        <PlaygroundPage key={`${snapshot.state.epoch}:${JSON.stringify(search)}`} />
      )}
    </RequirePermission>
  );
}
function PlaygroundPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { snapshot, services, apply, currentEpoch } = useSimulation();
  const scenarios = useApi(["playground-scenarios"], (s) => s.intelligence.getScenarios());
  const tenantId = scenarios.data?.some((s) => s.tenantId === search.tenant)
    ? search.tenant
    : snapshot.state.tenantId;
  const company =
    scenarios.data?.find(
      (s) => s.tenantId === tenantId && (!search.company || s.companyId === search.company),
    ) ?? scenarios.data?.find((s) => s.tenantId === tenantId);
  const persona = PERSONAS.find((p) => p.value === search.persona)?.value ?? "BUSINESS_OWNER";
  const question =
    FINANCIAL_QUESTIONS.find((q) => q.id === search.question) ?? FINANCIAL_QUESTIONS[4];
  const condition = CONDITIONS.find((c) => c.value === search.condition)?.value ?? "NORMAL";
  const asOf =
    /^\d{4}-\d{2}-\d{2}T/.test(search.asOf) && Number.isFinite(Date.parse(search.asOf))
      ? search.asOf
      : snapshot.state.now;
  const mode = search.mode === "ACCOUNTING_ONLY" ? "ACCOUNTING_ONLY" : "ENRICHED";
  const [result, setResult] = useState<IntelligenceResult | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [running, setRunning] = useState(false);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  const change = (patch: Partial<typeof search>) => {
    generation.current++;
    setResult(null);
    setError(null);
    setRunning(false);
    void navigate({ to: ".", search: (prev) => ({ ...prev, ...patch }), replace: true });
  };
  const clear = () => {
    generation.current++;
    setResult(null);
    setError(null);
    setRunning(false);
  };
  const run = async () => {
    if (!company || !question) return;
    const token = ++generation.current,
      epoch = currentEpoch();
    setRunning(true);
    setResult(null);
    setError(null);
    const input: IntelligenceInput = {
      tenantId,
      persona,
      companyId: company.companyId,
      asOf,
      questionId: question.id,
      mode,
      condition,
    };
    try {
      const response = await services.intelligence.run(input);
      if (token === generation.current && epoch === currentEpoch()) setResult(response.data);
    } catch (cause) {
      if (token === generation.current && epoch === currentEpoch()) setError(cause);
    } finally {
      if (token === generation.current) setRunning(false);
    }
  };
  const review = async (recordId: string) => {
    setError(null);
    try {
      await apply((s) => s.updateSettings({ now: asOf }));
      await apply((s) => s.switchContext({ tenantId, userId: "user-admin" }));
      await navigate({
        to: "/mapping",
        search: {
          record: recordId,
          instance: company?.sourceInstanceId ?? "",
          playground: "financial",
        },
      });
    } catch (cause) {
      setError(cause);
    }
  };
  return (
    <>
      <PageHeader
        section="Engineering"
        title="Integration Playground"
        description="Explore how verified entity mappings enable intelligence across connected business applications."
        actions={
          <Badge
            variant="outline"
            className="gap-1.5 border-warning/40 bg-warning-soft text-warning"
          >
            <FlaskConical className="size-3" />
            Simulation · Synthetic Data
          </Badge>
        }
      />
      <div className="mb-4 flex items-center gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="size-4 text-primary" />
        <span>
          Internal developer controls · Business-user entitlements enforced separately · No live
          accounting or AI services
        </span>
      </div>
      <Panel
        title="Scenario Configuration"
        actions={<Badge variant="secondary">Financial Intelligence</Badge>}
      >
        <div className="grid grid-cols-2 gap-3 p-4 lg:grid-cols-5">
          <Choice
            label="Demonstration tenant"
            value={tenantId}
            options={(scenarios.data ?? []).map((s) => ({
              value: s.tenantId,
              label: s.tenantName,
            }))}
            onChange={(tenant) => change({ tenant, company: "" })}
          />
          <Choice
            label="Simulated business user"
            value={persona}
            options={PERSONAS}
            onChange={(persona) => change({ persona })}
          />
          <Choice
            label="Accounting provider"
            value="TALLY"
            options={[{ value: "TALLY", label: "Tally" }]}
            onChange={() => {}}
            disabled
          />
          <Choice
            label="Accounting company"
            value={company?.companyId ?? ""}
            options={(scenarios.data ?? [])
              .filter((s) => s.tenantId === tenantId)
              .map((s) => ({ value: s.companyId, label: s.companyName }))}
            onChange={(company) => change({ company })}
          />
          <div>
            <label htmlFor="playground-as-of" className="mb-1 block text-xs text-muted-foreground">
              As-of date · IST
            </label>
            <Input
              id="playground-as-of"
              type="date"
              className="h-8 bg-card text-xs"
              value={calendarDate(asOf)}
              onChange={(e) => {
                if (e.target.value) change({ asOf: `${e.target.value}T10:00:00+05:30` });
              }}
            />
          </div>
        </div>
        <details className="border-t border-border px-4 py-3">
          <summary className="cursor-pointer text-xs font-medium">
            Simulation Conditions · {CONDITIONS.find((c) => c.value === condition)?.label}
          </summary>
          <div className="mt-3 max-w-xs">
            <Choice
              label="Service condition"
              value={condition}
              options={CONDITIONS}
              onChange={(condition) => change({ condition })}
            />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Conditions change actual service execution for this run. They do not change saved
            mappings.
          </p>
        </details>
      </Panel>
      <Panel title="Business Question" className="my-4">
        <div className="space-y-4 p-4">
          <Choice
            label="Predefined question"
            value={question?.id ?? "FI-05"}
            options={FINANCIAL_QUESTIONS.map((q) => ({
              value: q.id,
              label: `${q.id} · ${q.text}`,
            }))}
            onChange={(question) => change({ question })}
          />
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="w-full sm:max-w-sm">
              <Choice
                label="Mapping impact comparison"
                value={mode}
                options={[
                  { value: "ACCOUNTING_ONLY", label: "Accounting Only" },
                  { value: "ENRICHED", label: "Accounting + Verified Entity Mappings" },
                ]}
                onChange={(mode) => change({ mode })}
              />
            </div>
            <div className="flex gap-2">
              <Button onClick={() => void run()} disabled={running || !company}>
                <Play aria-hidden />
                {running ? "Running Intelligence…" : "Run Intelligence"}
              </Button>
              <Button variant="outline" onClick={clear}>
                <RotateCcw aria-hidden />
                Clear Results
              </Button>
            </div>
          </div>
          <div
            className="grid grid-cols-2 gap-2 md:grid-cols-5"
            aria-label="Participating applications"
          >
            {[
              { service: "Tally", label: "Required" },
              {
                service: "Entity Registry",
                label: mode === "ENRICHED" ? "Required for enrichment" : "Not required",
              },
              {
                service: "Business Contacts",
                label:
                  question?.contacts && mode === "ENRICHED"
                    ? "Required for enrichment"
                    : "Not required",
              },
              {
                service: "Deals",
                label:
                  question?.deals && mode === "ENRICHED"
                    ? "Required for enrichment"
                    : "Not required",
              },
              {
                service: "ShopTalk",
                label:
                  question?.interactions && mode === "ENRICHED"
                    ? "Required for enrichment"
                    : "Not required",
              },
            ].map((d) => {
              const step = result?.trace.find(
                (s) =>
                  s.service === d.service &&
                  (d.service !== "Entity Registry" ||
                    s.operation === "Resolve customer ledger identities"),
              );
              const restricted =
                persona === "ACCOUNTANT" &&
                ["Deals", "ShopTalk"].includes(d.service) &&
                d.label !== "Not required";
              const unavailable =
                condition === "ACCESS_CONTROL" ||
                CONDITIONS.find((c) => c.value === condition)?.label === `${d.service} unavailable`;
              const status =
                d.label === "Not required"
                  ? "Not required"
                  : step?.status === "RESTRICTED" || restricted
                    ? "Restricted"
                    : step?.status === "UNAVAILABLE" || unavailable
                      ? "Unavailable"
                      : "Available";
              return (
                <div key={d.service} className="rounded border border-border bg-muted/20 p-2.5">
                  <p className="text-xs font-semibold">{d.service}</p>
                  <p className="mt-1 text-[10px] text-muted-foreground">{d.label}</p>
                  <p
                    className={`mt-1 text-[11px] ${status === "Available" ? "text-primary" : "text-muted-foreground"}`}
                  >
                    {status}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </Panel>
      <InlineError error={scenarios.error ?? error} />
      {running && <LoadingState label="Executing authorised services" />}
      {result ? (
        <IntelligenceResultView result={result} onReview={(id) => void review(id)} />
      ) : (
        !running && (
          <>
            <Panel title="Intelligence Result">
              <div className="p-6 text-center">
                <FlaskConical className="mx-auto mb-2 size-6 text-muted-foreground" />
                <p className="text-sm font-medium">Ready to explore verified identity</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Run a predefined question, then inspect invoice evidence and change a mapping
                  using the Tenant Administrator context.
                </p>
              </div>
            </Panel>
            <Panel title="Execution Trace" className="mt-4">
              <p className="p-4 text-xs text-muted-foreground">
                Actual service calls, authorised counts and sanitised requests appear after
                execution.
              </p>
            </Panel>
          </>
        )
      )}
    </>
  );
}
function Choice({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="min-w-0">
      <label className="mb-1 block text-xs text-muted-foreground">{label}</label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger aria-label={label} className="h-8 w-full bg-card text-xs">
          <SelectValue placeholder="Select" />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
