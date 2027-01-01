import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Services } from "@/contracts/services";
import { routeTree } from "@/routeTree.gen";
import { loadServices } from "@/services";
import { createSimulatedServices } from "@/simulation";
import { COASTAL } from "@/simulation/seed/dataset";
import { IndexedDbDriver } from "@/simulation/storage/indexeddb-driver";

vi.mock("@/services", () => ({ loadServices: vi.fn() }));
// Render the actual child routes with their normal provider, but omit the HTML
// document shell and external CSS (jsdom does not load those resources).
vi.mock("@/routes/__root", async () => {
  const { createRootRouteWithContext, Outlet } = await import("@tanstack/react-router");
  const { SimulationProvider } = await import("@/hooks/use-simulation");
  const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    component: function TestRoot() {
      const { queryClient } = Route.useRouteContext();
      return (
        <QueryClientProvider client={queryClient}>
          <SimulationProvider>
            <Outlet />
          </SimulationProvider>
        </QueryClientProvider>
      );
    },
  });
  return { Route };
});

let api: Services;
let driver: IndexedDbDriver;
let client: QueryClient;
let sourceId: string;
let ids: Record<string, string>;
let before: unknown;
const stored = () =>
  driver.read(["mappings", "mappingEvents"], (tx) => ({
    mappings: tx.all("mappings"),
    events: tx.all("mappingEvents"),
  }));

beforeEach(async () => {
  driver = await IndexedDbDriver.open("navigation", new IDBFactory());
  api = await createSimulatedServices(driver);
  await api.simulation.switchContext({ userId: "user-developer" });
  await api.simulation.updateSettings({ latencyMs: 0 });
  await api.simulation.switchContext({ userId: "user-admin" });
  vi.mocked(loadServices).mockResolvedValue(api);
  ids = Object.fromEntries(
    (await api.entityRegistry.listEntities({ pageSize: 100 })).data.items.map((v) => [
      v.entity.displayId,
      v.entity.id,
    ]),
  );
  const source = (await api.entityMapping.listMappings({ instanceId: "ESSL-001", search: "00874" }))
    .data.items[0];
  if (!source) throw new Error("Missing conflict fixture");
  sourceId = source.record.id;
  before = await stored();
  vi.spyOn(api.entityMapping, "confirm");
  vi.spyOn(api.entityMapping, "reject");
  vi.spyOn(api.entityMapping, "establishManual");
  vi.spyOn(api.entityMapping, "deactivate");
  vi.spyOn(api.entityMapping, "refreshSuggestions");
  vi.spyOn(api.entityRegistry, "registerProvisional");
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
  cleanup();
  client.clear();
  // Every route journey must be read-only, including successful audit events.
  expect(await stored()).toEqual(before);
  for (const command of [
    api.entityMapping.confirm,
    api.entityMapping.reject,
    api.entityMapping.establishManual,
    api.entityMapping.deactivate,
    api.entityMapping.refreshSuggestions,
    api.entityRegistry.registerProvisional,
  ])
    expect(command).not.toHaveBeenCalled();
  driver.close();
  vi.restoreAllMocks();
});

async function open(path: string) {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { queryClient: client },
    defaultPendingMinMs: 0,
  });
  render(<RouterProvider router={router} />);
  return router;
}
async function review(code: string) {
  const router = await open(`/entities/${ids[code]}`);
  const panel = await screen.findByRole("region", { name: "Suggested source records" });
  fireEvent.click(await within(panel).findByRole("link", { name: /00874.*Review Mapping/ }));
  await screen.findByRole("region", { name: "Target Entity" });
  return router;
}
const target = () => screen.getByRole("region", { name: "Target Entity" });

describe("D04 route and drawer context", () => {
  it("AC2A-01 closing contextual conflict review clears its origin before ordinary unmapped navigation", async () => {
    const router = await review("ENT-004");
    fireEvent.click(
      within(screen.getByRole("dialog")).getAllByRole("button", { name: /^Close$/ })[0]!,
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(router.state.location.search["origin"]).toBe("");
    await act(async () => {
      await router.navigate({ to: "/mapping", search: (prev) => ({ ...prev, q: "00875" }) });
    });
    fireEvent.click(await screen.findByRole("button", { name: "Map 00875 David" }));
    await screen.findByRole("button", { name: "Search Existing Entities" }, { timeout: 5000 });
    expect(
      screen.queryByText(/The originating candidate is no longer available/),
    ).not.toBeInTheDocument();
    expect(router.state.location.search["origin"]).toBe("");
  });
  it.each(["ENT-004", "ENT-003"])(
    "A/B: review from %s selects the clicked canonical identity",
    async (code) => {
      const router = await review(code);
      expect(within(target()).getByText(code)).toBeVisible();
      expect(router.state.location.search["origin"]).toBe(ids[code]);
      expect(router.state.location.search["target"]).toBe("");
      expect(screen.queryByText(/Link Source Record: locate/)).not.toBeInTheDocument();
    },
  );
  it("C: deliberate candidate switching survives a route filter update", async () => {
    const router = await review("ENT-004");
    fireEvent.click(
      within(screen.getByRole("group", { name: "Candidates" })).getByRole("button", {
        name: /Suresh Kumar/,
      }),
    );
    await waitFor(() => expect(within(target()).getByText("ENT-003")).toBeVisible());
    await act(async () => {
      await router.navigate({ to: "/mapping", search: (prev) => ({ ...prev, q: "00874" }) });
    });
    expect(within(target()).getByText("ENT-003")).toBeVisible();
  });
  it("D: an unavailable origin requires explicit selection, never a fallback", async () => {
    await open(`/mapping?record=${sourceId}&origin=unavailable`);
    await screen.findByText(/The originating candidate is no longer available/);
    expect(screen.queryByRole("region", { name: "Target Entity" })).not.toBeInTheDocument();
    const candidates = screen.getByRole("group", { name: "Candidates" });
    for (const button of within(candidates).getAllByRole("button"))
      expect(button).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(within(candidates).getByRole("button", { name: /Sandeep Kumar/ }));
    await waitFor(() => expect(within(target()).getByText("ENT-004")).toBeVisible());
  });
  it("E: Clear Filters preserves the linking target and compatible entity type", async () => {
    const router = await open(`/entities/${ids["ENT-004"]}`);
    fireEvent.click(await screen.findByRole("link", { name: "Link Source Record" }));
    await screen.findByText(/Link Source Record: locate/);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), {
      target: { value: "00875" },
    });
    await waitFor(() => expect(router.state.location.search["q"]).toBe("00875"));
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(router.state.location.search["q"]).toBe(""));
    expect(router.state.location.search["target"]).toBe(ids["ENT-004"]);
    expect(router.state.location.search["entityType"]).toBe("TEAM_MEMBER");
    fireEvent.click(await screen.findByRole("button", { name: "Map 00875 David" }));
    await waitFor(() => expect(within(target()).getByText("ENT-004")).toBeVisible());
  });
  it("F: target compatibility cannot be cleared or overridden by an incompatible URL filter", async () => {
    const list = vi.spyOn(api.entityMapping, "listMappings");
    await open(`/mapping?target=${ids["ENT-004"]}&entityType=BUSINESS_ORGANISATION&q=00875`);
    const type = await screen.findByRole("combobox", { name: "Target entity type" });
    expect(type).toBeDisabled();
    await screen.findByRole("button", { name: "Map 00875 David" });
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ entityType: "TEAM_MEMBER" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(screen.getByRole("searchbox", { name: "Search" })).toHaveValue(""));
    expect(list.mock.calls.every(([query]) => query.entityType === "TEAM_MEMBER")).toBe(true);
  });
  it("F: explicit entity search excludes incompatible identities", async () => {
    await review("ENT-004");
    fireEvent.click(screen.getByRole("button", { name: "Search Other Entity" }));
    // Ranking reads every permitted native target before returning its top 25.
    await waitFor(
      () =>
        expect(within(screen.getByRole("dialog")).queryByText("Loading…")).not.toBeInTheDocument(),
      { timeout: 10000 },
    );
    const choices = screen.getAllByRole("button", { name: /^Compare with/ });
    const compatible = (
      await api.entityMapping.searchTargets({ sourceRecordId: sourceId, search: "" })
    ).data;
    expect(compatible.every((v) => v.entity.entityType.code === "TEAM_MEMBER")).toBe(true);
    expect(choices).toHaveLength(compatible.length);
    for (const candidate of compatible)
      expect(
        screen.getByRole("button", {
          name: `Compare with ${candidate.entity.entity.displayName} ${candidate.entity.masterReference ?? candidate.entity.entity.displayId}`,
        }),
      ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Compare with ABC Industries/ }),
    ).not.toBeInTheDocument();
  });
  it("G: an expired delegated reviewer cannot open the review workflow", async () => {
    await api.simulation.switchContext({ userId: "user-cia-expired" });
    await open(`/mapping?record=${sourceId}&origin=${ids["ENT-004"]}`);
    await screen.findByText("Access denied");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("G: viewer review remains read-only", async () => {
    await api.simulation.switchContext({ userId: "user-viewer" });
    await open(`/mapping?record=${sourceId}&origin=${ids["ENT-004"]}`);
    await screen.findByRole("region", { name: "Target Entity" });
    expect(within(target()).getByText("ENT-004")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Confirm Mapping/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Search Other Entity/ })).not.toBeInTheDocument();
  });
  it("G/H: out-of-scope target cannot expose a drawer or trigger any mapping write", async () => {
    await api.simulation.switchContext({ userId: "user-admin", tenantId: COASTAL });
    await open(`/mapping?record=${sourceId}&target=${ids["ENT-004"]}&entityType=TEAM_MEMBER`);
    await screen.findByRole("alert");
    expect(screen.queryByRole("region", { name: "Target Entity" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("Playground result isolation", () => {
  it("clears completed financial results when the business persona or tenant changes", async () => {
    await api.simulation.switchContext({ userId: "user-developer" });
    const router = await open("/integration-playground");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Run Intelligence" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Run Intelligence" }));
    await screen.findByRole("table", { name: "Financial intelligence results" });
    await act(async () => {
      await router.navigate({ to: "/integration-playground", search: { persona: "ACCOUNTANT" } });
    });
    expect(
      screen.queryByRole("table", { name: "Financial intelligence results" }),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Run Intelligence" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Run Intelligence" }));
    await screen.findByRole("table", { name: "Financial intelligence results" });
    expect(screen.queryByText("₹45,00,000")).not.toBeInTheDocument();
    await act(async () => {
      await router.navigate({
        to: "/integration-playground",
        search: { tenant: "tenant-coastal", company: "COASTAL-BOOK" },
      });
    });
    expect(
      screen.queryByRole("table", { name: "Financial intelligence results" }),
    ).not.toBeInTheDocument();
  });
  it("discards a response started before Clear Results or a scenario change", async () => {
    await api.simulation.switchContext({ userId: "user-developer" });
    const data = await api.intelligence.run({
      tenantId: "tenant-sunrise",
      persona: "BUSINESS_OWNER",
      companyId: "SUNRISE-BOOK",
      questionId: "FI-05",
      asOf: "2026-12-30T10:00:00+05:30",
      mode: "ENRICHED",
      condition: "NORMAL",
    });
    let finish!: (value: typeof data) => void;
    vi.spyOn(api.intelligence, "run").mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const router = await open("/integration-playground");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Run Intelligence" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Run Intelligence" }));
    await screen.findByRole("button", { name: "Running Intelligence…" });
    fireEvent.click(screen.getByRole("button", { name: "Clear Results" }));
    await act(async () => {
      finish(data);
    });
    expect(
      screen.queryByRole("table", { name: "Financial intelligence results" }),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Run Intelligence" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Run Intelligence" }));
    await screen.findByRole("button", { name: "Running Intelligence…" });
    await act(async () => {
      await router.navigate({
        to: "/integration-playground",
        search: { persona: "SALES_MANAGER" },
      });
      finish(data);
    });
    expect(
      screen.queryByRole("table", { name: "Financial intelligence results" }),
    ).not.toBeInTheDocument();
  });
});

describe("Workforce result context isolation", () => {
  it("W16 completed workforce results clear on persona, date, tenant and tab changes", async () => {
    await api.simulation.switchContext({ userId: "user-developer" });
    const router = await open("/integration-playground?tab=workforce");
    const execute = async () => {
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Run Question" })).toBeEnabled(),
      );
      fireEvent.click(screen.getByRole("button", { name: "Run Question" }));
      await screen.findByText("Priya Sharma");
    };
    await execute();
    for (const patch of [
      { persona: "WORKFORCE_EMPLOYEE" },
      { asOf: "2026-12-30T09:10:00+05:30" },
    ]) {
      await act(async () => {
        await router.navigate({
          to: "/integration-playground",
          search: { tab: "workforce", ...patch },
        });
      });
      expect(screen.queryByText("Priya Sharma")).not.toBeInTheDocument();
      await execute();
    }
    await act(async () => {
      await router.navigate({
        to: "/integration-playground",
        search: { tab: "workforce", tenant: COASTAL },
      });
    });
    expect(screen.queryByText("Priya Sharma")).not.toBeInTheDocument();
    await act(async () => {
      await router.navigate({ to: "/integration-playground", search: { tab: "financial" } });
    });
    expect(screen.queryByRole("region", { name: "Supporting Records" })).not.toBeInTheDocument();
  });
  it("W16 in-flight workforce response cannot return after Clear Results or reporting-date changes", async () => {
    await api.simulation.switchContext({ userId: "user-developer" });
    const data = await api.workforceIntelligence.run({
      tenantId: "tenant-sunrise",
      persona: "BUSINESS_OWNER",
      asOf: "2026-12-30T10:00:00+05:30",
      questionId: "WI-01",
      condition: "NORMAL",
    });
    let finish!: (value: typeof data) => void;
    vi.spyOn(api.workforceIntelligence, "run").mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const router = await open("/integration-playground?tab=workforce");
    await screen.findByRole("button", { name: "Run Question" });
    fireEvent.click(screen.getByRole("button", { name: "Run Question" }));
    await screen.findByRole("button", { name: "Running Question…" });
    fireEvent.click(screen.getByRole("button", { name: "Clear Results" }));
    await act(async () => {
      finish(data);
    });
    expect(screen.queryByText("Priya Sharma")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Run Question" }));
    await screen.findByRole("button", { name: "Running Question…" });
    await act(async () => {
      await router.navigate({
        to: "/integration-playground",
        search: { tab: "workforce", asOf: "2026-12-31T10:00:00+05:30" },
      });
      finish(data);
    });
    expect(screen.queryByText("Priya Sharma")).not.toBeInTheDocument();
  });
});
