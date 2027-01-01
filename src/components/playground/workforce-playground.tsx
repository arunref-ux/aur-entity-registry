import { getRouteApi } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { FlaskConical, Play, RotateCcw } from "lucide-react";
import { PageHeader, Panel } from "@/components/common/page";
import { InlineError, LoadingState } from "@/components/common/states";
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
  WORKFORCE_QUESTIONS,
  coversReportingDay,
  type WorkforcePersona,
  type WorkforceCondition,
  type WorkforceResult,
  type UnresolvedPunch,
} from "@/domain/workforce";
import { useSimulation } from "@/hooks/use-simulation";
import { calendarDate } from "@/domain/financial";
import { formatDateTime } from "@/domain/time";
const route = getRouteApi("/integration-playground");
const PERSONAS: { value: WorkforcePersona; label: string }[] = [
  { value: "BUSINESS_OWNER", label: "Business Owner · Organisation scope" },
  { value: "WORKFORCE_MANAGER", label: "Workforce Manager · Limited scope" },
  { value: "WORKFORCE_EMPLOYEE", label: "Employee · Self only" },
  { value: "ACCOUNTANT", label: "Accountant · No workforce permissions" },
];
const CONDITIONS: { value: WorkforceCondition; label: string }[] = [
  { value: "NORMAL", label: "Normal operation" },
  { value: "ESSL", label: "eSSL unavailable" },
  { value: "ESSL_STALE", label: "eSSL stale coverage" },
  { value: "ENTITY_REGISTRY", label: "Entity Registry unavailable" },
  { value: "ATTENDANCE_LEAVE", label: "Attendance & Leave unavailable" },
  { value: "LEAVE", label: "Leave evidence unavailable" },
  { value: "TASKS_CALENDAR", label: "Tasks & Calendar unavailable" },
  { value: "TEAM_MANAGEMENT", label: "Team Management unavailable" },
  { value: "ACCESS_CONTROL", label: "Access Control unavailable" },
  { value: "NATIVE_ONLY", label: "eSSL and Entity Registry unavailable" },
];
function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <div className="min-w-0">
      <label className="mb-1 block text-xs text-muted-foreground">{label}</label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label} className="h-8 w-full bg-card text-xs">
          <SelectValue />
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
export function WorkforcePlayground() {
  const search = route.useSearch(),
    navigate = route.useNavigate();
  const { snapshot, services, apply, currentEpoch } = useSimulation();
  const tenantId = snapshot.tenants.some((t) => t.id === search.tenant)
    ? search.tenant
    : snapshot.state.tenantId;
  const persona = PERSONAS.find((p) => p.value === search.persona)?.value ?? "BUSINESS_OWNER";
  const question =
    WORKFORCE_QUESTIONS.find((q) => q.id === search.question) ?? WORKFORCE_QUESTIONS[0]!;
  const condition = CONDITIONS.find((c) => c.value === search.condition)?.value ?? "NORMAL";
  const asOf =
    Number.isFinite(Date.parse(search.asOf)) && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(search.asOf)
      ? search.asOf
      : snapshot.state.now;
  const [result, setResult] = useState<WorkforceResult | null>(null),
    [error, setError] = useState<unknown>(null),
    [running, setRunning] = useState(false);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  const clear = () => {
    generation.current++;
    setResult(null);
    setError(null);
    setRunning(false);
  };
  const change = (patch: Partial<typeof search>) => {
    clear();
    void navigate({ to: ".", search: (prev) => ({ ...prev, ...patch }), replace: true });
  };
  const run = async () => {
    const token = ++generation.current,
      epoch = currentEpoch();
    setRunning(true);
    setResult(null);
    setError(null);
    try {
      const r = await services.workforceIntelligence.run({
        tenantId,
        persona,
        questionId: question.id,
        condition,
        asOf,
      });
      if (token === generation.current && epoch === currentEpoch()) setResult(r.data);
    } catch (e) {
      if (token === generation.current && epoch === currentEpoch()) setError(e);
    } finally {
      if (token === generation.current) setRunning(false);
    }
  };
  const review = async (u: UnresolvedPunch) => {
    try {
      await apply((s) => s.updateSettings({ now: asOf }));
      await apply((s) => s.switchContext({ tenantId, userId: "user-admin" }));
      const records = (
        await services.entityMapping.listMappings({
          instanceId: u.punch.sourceInstanceId,
          search: u.punch.sourceRecordId,
          pageSize: 100,
        })
      ).data.items;
      const source = records.find(
        (r) =>
          r.record.namespace === u.punch.namespace &&
          r.record.sourceObjectType === u.punch.sourceObjectType &&
          r.record.sourceRecordId === u.punch.sourceRecordId,
      );
      await navigate({
        to: "/mapping",
        search: {
          instance: u.punch.sourceInstanceId,
          ...(source ? { record: source.record.id } : {}),
          playground: "workforce",
        },
      });
    } catch (e) {
      setError(e);
    }
  };
  return (
    <>
      <PageHeader
        section="Engineering"
        title="Integration Playground"
        description="Workforce intelligence from authorised application records and verified external identities."
        actions={
          <Badge variant="outline" className="border-warning/40 bg-warning-soft text-warning">
            <FlaskConical className="mr-1 size-3" />
            Simulation · Synthetic Data
          </Badge>
        }
      />
      <p className="mb-4 text-xs text-muted-foreground">
        Internal developer controls · Business-user permissions enforced independently · Read-only
        questions
      </p>
      <Panel
        title="Scenario Configuration"
        actions={<Badge variant="secondary">Workforce Intelligence</Badge>}
      >
        <div className="grid gap-3 p-4 sm:grid-cols-3">
          <Choice
            label="Demonstration tenant"
            value={tenantId}
            options={snapshot.tenants.map((t) => ({ value: t.id, label: t.name }))}
            onChange={(tenant) => change({ tenant })}
          />
          <Choice
            label="Simulated workforce user"
            value={persona}
            options={PERSONAS}
            onChange={(persona) => change({ persona })}
          />
          <div>
            <label htmlFor="workforce-as-of" className="mb-1 block text-xs text-muted-foreground">
              Reporting date and time · IST
            </label>
            <Input
              id="workforce-as-of"
              type="datetime-local"
              className="h-8 text-xs"
              value={new Date(Date.parse(asOf) + 330 * 60_000).toISOString().slice(0, 16)}
              onChange={(e) => {
                if (e.target.value) change({ asOf: `${e.target.value}:00+05:30` });
              }}
            />
          </div>
        </div>
        <details className="border-t border-border px-4 py-3">
          <summary className="cursor-pointer text-xs font-medium">
            Simulation Conditions · {CONDITIONS.find((c) => c.value === condition)?.label}
          </summary>
          <div className="mt-3 max-w-sm">
            <Choice
              label="Workforce service condition"
              value={condition}
              options={CONDITIONS}
              onChange={(condition) => change({ condition })}
            />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Conditions affect actual service calls, not saved mappings. Seeded coverage: 30 December
            2026, midnight to 10:00 am IST.
          </p>
        </details>
      </Panel>
      <Panel title="Workforce Question" className="my-4">
        <div className="space-y-4 p-4">
          <Choice
            label="Predefined workforce question"
            value={question.id}
            options={WORKFORCE_QUESTIONS.map((q) => ({
              value: q.id,
              label: `${q.id} · ${q.text}`,
            }))}
            onChange={(question) => change({ question })}
          />
          <div className="flex flex-wrap gap-2">
            <Button disabled={running} onClick={() => void run()}>
              <Play aria-hidden />
              {running ? "Running Question…" : "Run Question"}
            </Button>
            <Button variant="outline" onClick={clear}>
              <RotateCcw aria-hidden />
              Clear Results
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {question.id === "WI-04"
              ? "Native interoperability: Team Management → Attendance & Leave → Tasks & Calendar. No eSSL or Entity Registry calls."
              : "External interoperability: eSSL → Entity Registry at each punch timestamp → authorised Team Members. Negative conclusions require complete evidence."}
          </p>
        </div>
      </Panel>
      <InlineError error={error} />
      {running && <LoadingState label="Executing authorised workforce services" />}
      {result ? (
        <>
          <Panel
            title="Workforce Answer"
            actions={<Badge variant="outline">{result.status}</Badge>}
          >
            <div className="space-y-3 p-4">
              <p className="text-sm font-medium" role="status">
                {result.summary}
              </p>
              <p className="text-xs text-muted-foreground">
                {calendarDate(result.input.asOf)} · {formatDateTime(result.input.asOf)} ·{" "}
                {PERSONAS.find((p) => p.value === result.input.persona)?.label}
              </p>
              <ul
                className="list-disc space-y-1 pl-4 text-xs text-muted-foreground"
                aria-label="Workforce qualifications"
              >
                {result.qualifications.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
            </div>
          </Panel>
          <Panel title="Supporting Records" className="mt-4">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-xs">
                <thead className="border-b border-border bg-muted/40">
                  <tr>
                    {["Team Member", "Department", "Outcome", "Check-in · IST", "Evidence"].map(
                      (h) => (
                        <th key={h} className="p-3 font-medium">
                          {h}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((r) => (
                    <tr key={r.member.memberId} className="border-b border-border">
                      <td className="p-3">
                        <p className="font-medium">{r.member.name}</p>
                        <span className="text-muted-foreground">{r.member.memberId}</span>
                      </td>
                      <td className="p-3">{r.member.department ?? "Not supplied"}</td>
                      <td className="p-3">
                        <Badge variant="outline">{r.outcome.replaceAll("_", " ")}</Badge>
                      </td>
                      <td className="p-3">{r.checkIn ? formatDateTime(r.checkIn) : "—"}</td>
                      <td className="max-w-sm p-3">
                        <ul className="space-y-1">
                          {r.evidence.map((e) => (
                            <li key={e}>{e}</li>
                          ))}
                          {r.tasks.map((t) => (
                            <li key={t.id}>
                              {t.title} · Critical · Due {t.dueDate}
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!result.rows.length && (
                <p className="p-4 text-xs text-muted-foreground">
                  No authorised matching records. Review evidence qualifications before drawing a
                  negative conclusion.
                </p>
              )}
            </div>
          </Panel>
          {result.unresolved.length > 0 && (
            <Panel title="Unresolved External Evidence" className="mt-4">
              <div className="divide-y divide-border">
                {result.unresolved.map((u) => (
                  <div
                    key={u.punch.id}
                    className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs"
                  >
                    <div>
                      <p className="font-medium">
                        {u.punch.sourceInstanceId} · {u.punch.namespace} · {u.punch.sourceRecordId}
                      </p>
                      <p>
                        {formatDateTime(u.punch.at)} · {u.reason} · No employee attribution
                      </p>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => void review(u)}>
                      Review {u.punch.sourceRecordId} mapping
                    </Button>
                  </div>
                ))}
              </div>
            </Panel>
          )}
          <Panel title="Evidence Coverage" className="mt-4">
            <div className="space-y-2 p-4 text-xs">
              {result.coverage.map((c) => (
                <p key={c.id}>
                  {c.sourceInstanceId} · {c.namespace} · {formatDateTime(c.from)} –{" "}
                  {formatDateTime(c.through)} ·{" "}
                  {!c.available
                    ? "Unavailable"
                    : !coversReportingDay(c, result.input.asOf)
                      ? "Insufficient coverage"
                      : "Covered through reporting instant"}
                </p>
              ))}
              {!result.coverage.length && (
                <p className="text-muted-foreground">
                  {result.input.questionId === "WI-04"
                    ? "External attendance evidence not required."
                    : "No applicable attendance coverage retrieved."}
                </p>
              )}
            </div>
          </Panel>
          <Panel
            title="Execution Trace"
            className="mt-4"
            actions={
              <span className="text-[10px] font-mono text-muted-foreground">
                {result.correlationId}
              </span>
            }
          >
            <div className="divide-y divide-border">
              {result.trace.map((s, i) => (
                <details key={i} className="px-4 py-3">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono text-muted-foreground">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <span className="font-semibold">{s.service}</span>
                    <span>{s.operation}</span>
                    <Badge variant="outline" className="ml-auto">
                      {s.status}
                    </Badge>
                    <span>
                      {s.resultCount} result · {s.durationMs} ms
                    </span>
                  </summary>
                  <div className="mt-2 space-y-2 rounded bg-muted/50 p-3 text-xs">
                    <p>{s.summary}</p>
                    <pre className="whitespace-pre-wrap break-all">
                      {JSON.stringify(s.request, null, 2)}
                    </pre>
                  </div>
                </details>
              ))}
            </div>
          </Panel>
        </>
      ) : (
        !running && (
          <Panel title="Workforce Answer">
            <p className="p-6 text-center text-sm text-muted-foreground">
              Choose a question and run it to inspect authorised workforce evidence.
            </p>
          </Panel>
        )
      )}
    </>
  );
}
