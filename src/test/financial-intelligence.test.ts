import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Services } from "@/contracts/services";
import {
  eligibleInvoice,
  FINANCIAL_QUESTIONS,
  type IntelligenceInput,
  type Invoice,
} from "@/domain/financial";
import { SimulationRuntime } from "@/simulation/runtime";
import { createSimulatedServices } from "@/simulation";
import { createDemoDataset, DEFAULT_NOW } from "@/simulation/seed/dataset";
import { appendFinancialDemo } from "@/simulation/seed/financial";
import { IndexedDbDriver } from "@/simulation/storage/indexeddb-driver";
import { initialiseStorage, writeDataset } from "@/simulation/storage/migrations";
import { STORE_NAMES } from "@/simulation/storage/schema";
import { LocalStorageDriver } from "@/simulation/storage/local-storage-driver";
let api: Services;
let driver: IndexedDbDriver;
let factory: IDBFactory;
const INPUT: IntelligenceInput = {
  tenantId: "tenant-sunrise",
  companyId: "SUNRISE-BOOK",
  persona: "BUSINESS_OWNER",
  questionId: "FI-05",
  asOf: DEFAULT_NOW,
  mode: "ENRICHED",
  condition: "NORMAL",
};
const run = async (patch: Partial<IntelligenceInput> = {}) =>
  (await api.intelligence.run({ ...INPUT, ...patch })).data;
const ledger = async (code: string) => {
  await api.simulation.switchContext({ userId: "user-admin" });
  const source = (await api.entityMapping.listMappings({ instanceId: "TALLY-001", search: code }))
    .data.items[0];
  if (!source) throw new Error("Missing Tally source");
  return source;
};
async function confirmSunrise() {
  const source = await ledger("LED-401");
  const mapping = source.pending[0]?.mapping;
  if (!mapping) throw new Error("Missing suggestion");
  const result = (
    await api.entityMapping.confirm({ mappingId: mapping.id, expectedRevision: mapping.revision })
  ).data;
  await api.simulation.switchContext({ userId: "user-developer" });
  return result;
}
async function mapDelta() {
  const source = await ledger("LED-502");
  const entity = (
    await api.entityRegistry.listEntities({
      search: "Delta Engineering",
      entityType: "ORGANISATION",
    })
  ).data.items[0];
  if (!entity) throw new Error("Missing Delta entity");
  const mapping = (
    await api.entityMapping.establishManual({
      sourceRecordId: source.record.id,
      entityId: entity.entity.id,
      reason: "Verified customer ledger using authoritative GSTIN",
      concurrencyToken: source.concurrencyToken,
    })
  ).data;
  await api.simulation.switchContext({ userId: "user-developer" });
  return mapping;
}
beforeEach(async () => {
  factory = new IDBFactory();
  driver = await IndexedDbDriver.open("financial", factory);
  api = await createSimulatedServices(driver);
  await api.simulation.switchContext({ userId: "user-developer" });
  await api.simulation.updateSettings({ latencyMs: 0 });
});
afterEach(() => {
  driver.close();
  vi.restoreAllMocks();
});
const INVOICE: Invoice = {
  id: "test",
  tenantId: "tenant-sunrise",
  companyId: "SUNRISE-BOOK",
  ledgerId: "LED-342",
  number: "TEST-1",
  invoiceDate: "2026-06-01",
  dueDate: "2026-09-30",
  originalMinor: 10000000,
  payments: [],
  credits: [],
  cancelled: false,
  currency: "INR",
};
describe("Accounting rules", () => {
  it("AC2A-06 strictly excludes exactly 90 days but includes 91 using due date, not invoice age", () => {
    expect(eligibleInvoice({ ...INVOICE, dueDate: "2026-10-01" }, DEFAULT_NOW)).toBeNull();
    expect(eligibleInvoice(INVOICE, DEFAULT_NOW)).toMatchObject({
      daysOverdue: 91,
      outstandingMinor: 10000000,
    });
    expect(eligibleInvoice({ ...INVOICE, dueDate: "2026-11-01" }, DEFAULT_NOW)).toBeNull();
  });
  it("AC2A-07 excludes cancelled, fully settled, future-issued and future-due invoices", () => {
    expect(eligibleInvoice({ ...INVOICE, cancelled: true }, DEFAULT_NOW)).toBeNull();
    expect(
      eligibleInvoice(
        { ...INVOICE, payments: [{ amountMinor: 10000000, effectiveDate: "2026-12-30" }] },
        DEFAULT_NOW,
      ),
    ).toBeNull();
    expect(eligibleInvoice({ ...INVOICE, invoiceDate: "2027-01-01" }, DEFAULT_NOW)).toBeNull();
    expect(eligibleInvoice({ ...INVOICE, dueDate: "2027-01-01" }, DEFAULT_NOW)).toBeNull();
  });
  it("AC2A-08 applies dated payments and credits on or before the as-of calendar date in IST", () => {
    const invoice = {
      ...INVOICE,
      dueDate: "2026-09-01",
      payments: [
        { amountMinor: 2000000, effectiveDate: "2026-12-30" },
        { amountMinor: 4000000, effectiveDate: "2026-12-31" },
      ],
      credits: [{ amountMinor: 1000000, effectiveDate: "2026-12-29" }],
    };
    expect(eligibleInvoice(invoice, "2026-12-29T20:00:00Z")?.outstandingMinor).toBe(7000000);
    expect(eligibleInvoice(invoice, "2026-12-29T10:00:00+05:30")?.outstandingMinor).toBe(9000000);
  });
});
describe("Actual financial services and mapping state", () => {
  it("AC2A-02 Tally appears in all existing registry projections and native Organisation compatibility", async () => {
    await api.simulation.switchContext({ userId: "user-admin" });
    expect(
      (await api.connectorRegistry.listSourceInstances()).data.some((i) => i.provider === "TALLY"),
    ).toBe(true);
    expect(
      (await api.entityRegistry.getDashboardSummary()).data.instances.some(
        (i) => i.instance.provider === "TALLY",
      ),
    ).toBe(true);
    const source = (await api.connectorRegistry.listSourceRecords({ instanceId: "TALLY-001" }))
      .data;
    expect(source.total).toBe(4);
    expect(source.items.every((s) => s.compatibleTypes.includes("ORGANISATION"))).toBe(true);
    expect((await api.audit.listHistory({ application: "Tally" })).data.total).toBe(3);
    const abc = source.items.find((s) => s.record.sourceRecordId === "LED-342")?.linked;
    expect(abc).toBeTruthy();
    expect(
      (await api.entityRegistry.getEntityMappings(abc!.entity.entity.id)).data.verified.filter(
        (m) => m.source.instance.provider === "TALLY",
      ),
    ).toHaveLength(2);
  });
  it("AC2A-05/09/10 baseline is 25,45,000, ABC consolidates to 12,50,000 without multiplying invoices", async () => {
    const result = await run();
    expect(result.totalOutstandingMinor).toBe(254500000);
    expect(result.sourceLedgerCount).toBe(4);
    expect(result.resolvedOrganisationCount).toBe(1);
    expect(result.unresolvedSourceCount).toBe(2);
    expect(result.rows).toHaveLength(3);
    const abc = result.rows.find((r) => r.name === "ABC Industries Pvt Ltd")!;
    expect(abc.outstandingMinor).toBe(125000000);
    expect(abc.ledgers).toHaveLength(2);
    expect(abc.invoices).toHaveLength(4);
    expect(new Set(abc.invoices.map((i) => i.id)).size).toBe(4);
    expect(abc.contacts.value?.contacts).toHaveLength(2);
    expect(abc.deals.value?.reduce((s, d) => s + d.valueMinor, 0)).toBe(450000000);
    expect(abc.interactions.value?.[0]?.at).toBe("2026-12-27T11:00:00+05:30");
  });
  it("AC2A-11 suggested and unmapped identities never retrieve guessed native information", async () => {
    const result = await run();
    for (const name of ["Sunrise Enterprises", "Delta Engineering"]) {
      const row = result.rows.find((r) => r.name === name)!;
      expect(row.entityInternalId).toBeNull();
      expect(row.organisationId).toBeNull();
      expect(row.contacts.value).toBeNull();
      expect(row.deals.value).toBeNull();
      expect(row.interactions.value).toBeNull();
    }
    const native = result.trace.find((s) => s.service === "Business Contacts")!;
    expect(native.request["organisationIds"]).toEqual(["ORG-001"]);
  });
  it("AC2A-12/14 confirming and manually mapping real sources changes enrichment but not balances", async () => {
    const before = await run();
    await confirmSunrise();
    const next = await run();
    const sunrise = next.rows.find((r) => r.name === "Sunrise Enterprises")!;
    expect(sunrise.contacts.state).toBe("AVAILABLE");
    expect(sunrise.deals.value).toEqual([]);
    expect(sunrise.interactions.value?.[0]?.at).toBe("2026-11-18T11:00:00+05:30");
    await mapDelta();
    const after = await run();
    const delta = after.rows.find((r) => r.name === "Delta Engineering")!;
    expect(delta.deals.value?.reduce((s, d) => s + d.valueMinor, 0)).toBe(180000000);
    expect(delta.interactions.value?.[0]?.at).toBe("2026-12-29T11:00:00+05:30");
    expect(before.totalOutstandingMinor).toBe(254500000);
    expect(next.totalOutstandingMinor).toBe(254500000);
    expect(after.totalOutstandingMinor).toBe(254500000);
  });
  it("AC2A-13/15 deactivation removes current enrichment while historical resolution remains", async () => {
    await api.simulation.updateSettings({ now: "2026-12-29T10:00:00+05:30" });
    const mapping = await confirmSunrise();
    await api.simulation.switchContext({ userId: "user-admin" });
    await api.entityMapping.deactivate({
      mappingId: mapping.id,
      expectedRevision: mapping.revision,
      effectiveUntil: "2026-12-30T09:59:00+05:30",
      reason: "End this association",
    });
    await api.simulation.switchContext({ userId: "user-developer" });
    const now = await run(),
      historical = await run({ asOf: "2026-12-30T09:58:00+05:30" });
    expect(historical.rows.find((r) => r.name === "Sunrise Enterprises")?.contacts.state).toBe(
      "AVAILABLE",
    );
    expect(now.rows.find((r) => r.name === "Sunrise Enterprises")?.contacts.value).toBeNull();
    expect(now.totalOutstandingMinor).toBe(254500000);
    expect(historical.totalOutstandingMinor).toBe(254500000);
  });
  it("AC2A-15 historical verified windows resolve before but not at the exclusive end", async () => {
    await api.simulation.updateSettings({ now: "2026-12-29T10:00:00+05:30" });
    const mapping = await confirmSunrise();
    await api.simulation.switchContext({ userId: "user-admin" });
    await api.entityMapping.deactivate({
      mappingId: mapping.id,
      expectedRevision: mapping.revision,
      effectiveUntil: DEFAULT_NOW,
      reason: "Close effective window",
    });
    await api.simulation.switchContext({ userId: "user-developer" });
    expect(
      (await run({ asOf: "2026-12-30T09:59:00+05:30" })).rows.find(
        (r) => r.name === "Sunrise Enterprises",
      )?.contacts.state,
    ).toBe("AVAILABLE");
    expect(
      (await run()).rows.find((r) => r.name === "Sunrise Enterprises")?.contacts.value,
    ).toBeNull();
  });
  it("AC2A-16 Accounting Only performs no registry/native lookups and does not mutate mappings", async () => {
    const resolve = vi.spyOn(api.entityRegistry, "resolve"),
      contact = vi.spyOn(api.businessContacts, "getOrganisationContexts"),
      deals = vi.spyOn(api.deals, "getOpenDeals"),
      interactions = vi.spyOn(api.shopTalk, "getInteractions");
    const before = await driver.read(["mappings", "mappingEvents"], (tx) => [
      tx.all("mappings"),
      tx.all("mappingEvents"),
    ]);
    const result = await run({ mode: "ACCOUNTING_ONLY" });
    expect(result.totalOutstandingMinor).toBe(254500000);
    expect(result.rows).toHaveLength(4);
    for (const spy of [resolve, contact, deals, interactions]) expect(spy).not.toHaveBeenCalled();
    expect(
      await driver.read(["mappings", "mappingEvents"], (tx) => [
        tx.all("mappings"),
        tx.all("mappingEvents"),
      ]),
    ).toEqual(before);
  });
  it.each(FINANCIAL_QUESTIONS.map((q) => q.id))(
    "AC2A-04 %s executes only its required native capabilities",
    async (questionId) => {
      await confirmSunrise();
      await mapDelta();
      const contacts = vi.spyOn(api.businessContacts, "getOrganisationContexts"),
        deals = vi.spyOn(api.deals, "getOpenDeals"),
        interactions = vi.spyOn(api.shopTalk, "getInteractions");
      const result = await run({ questionId });
      expect(result.totalOutstandingMinor).toBe(254500000);
      if (questionId === "FI-03")
        expect(result.rows.map((r) => r.name)).toEqual([
          "ABC Industries Pvt Ltd",
          "Delta Engineering",
        ]);
      if (questionId === "FI-04")
        expect(result.rows.map((r) => r.name)).toEqual(["Sunrise Enterprises"]);
      expect(contacts.mock.calls.length).toBe(questionId === "FI-05" ? 1 : 0);
      expect(deals.mock.calls.length).toBe(["FI-03", "FI-05"].includes(questionId) ? 1 : 0);
      expect(interactions.mock.calls.length).toBe(
        ["FI-02", "FI-04", "FI-05"].includes(questionId) ? 1 : 0,
      );
    },
  );
  it("FI-04 unknown, restricted and failed interaction evidence is unassessed, never a no-contact assertion", async () => {
    const unresolved = await run({ questionId: "FI-04" });
    expect(unresolved.unassessedCount).toBe(2);
    await confirmSunrise();
    await mapDelta();
    const restricted = await run({ questionId: "FI-04", persona: "ACCOUNTANT" });
    expect(restricted.unassessedCount).toBe(3);
    expect(restricted.rows.every((r) => r.assessment === "UNASSESSED")).toBe(true);
    const failed = await run({ questionId: "FI-04", condition: "SHOPTALK" });
    expect(failed.unassessedCount).toBe(3);
    expect(failed.rows.every((r) => r.assessment === "UNASSESSED")).toBe(true);
  });
});
describe("Business entitlements, failures and traces", () => {
  it("Controlled synthetic business contexts cannot commit writes even with a valid issued handle", async () => {
    const runtime = new SimulationRuntime(driver);
    await expect(
      runtime.call(undefined, async (actor) => {
        const delegated = await runtime.demonstration(
          actor,
          INPUT.tenantId,
          INPUT.persona,
          INPUT.asOf,
          "NORMAL",
        );
        const ctx = delegated.upstream;
        if (!ctx) throw new Error("Missing delegated context");
        return runtime.commit(ctx, ["invoices"], (tx) => tx.clear("invoices"));
      }),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    expect((await run()).totalOutstandingMinor).toBe(254500000);
  });
  it("Tally provider enforces delegated scope and every part of the complete source identity", async () => {
    const source = await ledger("LED-342");
    for (const patch of [
      { tenantId: "tenant-coastal" },
      { sourceInstanceId: "TALLY-101" },
      { namespace: "other-book" },
      { sourceObjectType: "EMPLOYEE" },
      { sourceRecordId: "342" },
    ])
      await expect(api.tally.readLive({ ...source.record, ...patch }, {})).rejects.toMatchObject({
        code: "VALIDATION_FAILED",
      });
    await api.simulation.switchContext({ userId: "user-cia" });
    await expect(api.tally.readLive(source.record, {})).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    await expect(api.tally.readLiveMany([source.record], {})).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
  });
  it("AC2A-17/18 Accountant cannot recover sales or interaction data in any response or trace", async () => {
    const result = await run({ persona: "ACCOUNTANT" });
    expect(result.totalOutstandingMinor).toBe(254500000);
    const abc = result.rows[0]!;
    expect(abc.contacts.value?.contacts).toHaveLength(1);
    expect(abc.contacts.value?.contacts[0]?.role).toBe("Finance Manager");
    expect(abc.deals.state).toBe("RESTRICTED");
    expect(abc.interactions.state).toBe("RESTRICTED");
    const raw = JSON.stringify(result);
    for (const privateValue of [
      "Commercial opportunity",
      "Confidential negotiation strategy",
      "Discussed invoice follow-up",
      "450000000",
      "Managing Director",
    ])
      expect(raw).not.toContain(privateValue);
    expect(
      result.trace
        .filter((s) => ["Deals", "ShopTalk"].includes(s.service))
        .every((s) => s.status === "RESTRICTED" && s.resultCount === 0),
    ).toBe(true);
  });
  it("AC2A-19 explicitly assigned Sales Manager sees only ABC ledgers and 12,50,000 total", async () => {
    const result = await run({ persona: "SALES_MANAGER" });
    expect(result.totalOutstandingMinor).toBe(125000000);
    expect(result.rows).toHaveLength(1);
    expect(result.sourceLedgerCount).toBe(2);
    const raw = JSON.stringify(result);
    for (const value of [
      "LED-401",
      "LED-502",
      "Sunrise Enterprises",
      "Delta Engineering",
      "87500000",
      "42000000",
    ])
      expect(raw).not.toContain(value);
    expect(
      (await run({ persona: "SALES_MANAGER", mode: "ACCOUNTING_ONLY" })).totalOutstandingMinor,
    ).toBe(125000000);
  });
  it("Sales Manager mapping to an unassigned organisation cannot reveal that organisation name or CRM data", async () => {
    const source = await ledger("LED-342");
    const delta = (
      await api.entityRegistry.listEntities({
        entityType: "ORGANISATION",
        search: "Delta Engineering",
      })
    ).data.items[0]!;
    await api.entityMapping.establishManual({
      sourceRecordId: source.record.id,
      entityId: delta.entity.id,
      concurrencyToken: source.concurrencyToken,
      replaceVerified: true,
      reason: "Explicit correction with conflicting GSTIN",
    });
    await api.simulation.switchContext({ userId: "user-developer" });
    const raw = JSON.stringify(await run({ persona: "SALES_MANAGER" }));
    expect(raw).not.toContain("Delta Engineering");
    expect(raw).not.toContain("ORG-003");
    expect(raw).not.toContain("180000000");
  });
  it("AC2A-20 ShopTalk unavailable is not no recorded interaction", async () => {
    const result = await run({ condition: "SHOPTALK" });
    expect(result.totalOutstandingMinor).toBe(254500000);
    expect(result.rows[0]?.interactions.state).toBe("UNAVAILABLE");
    expect(result.rows[0]?.interactions.value).toBeNull();
  });
  it("AC2A-21 Deals unavailable is not zero open deals", async () => {
    const result = await run({ condition: "DEALS" });
    expect(result.totalOutstandingMinor).toBe(254500000);
    expect(result.rows[0]?.deals.state).toBe("UNAVAILABLE");
    expect(result.rows[0]?.deals.value).toBeNull();
  });
  it("AC2A-22 Tally failure yields unavailable, not a zero balance", async () => {
    const result = await run({ condition: "TALLY" });
    expect(result.status).toBe("UNAVAILABLE");
    expect(result.totalOutstandingMinor).toBeNull();
    expect(result.rows).toEqual([]);
    expect(result.trace.some((s) => s.service === "Entity Registry")).toBe(false);
  });
  it("AC2A-23 Access Control failure returns no protected financial or native data", async () => {
    const result = await run({ condition: "ACCESS_CONTROL" });
    expect(result.totalOutstandingMinor).toBeNull();
    expect(result.rows).toEqual([]);
    expect(result.trace).toHaveLength(1);
    expect(result.trace[0]?.service).toBe("Access Control");
    expect(result.trace[0]?.status).toBe("UNAVAILABLE");
  });
  it("AC2A-24 Registry failure preserves independently authorised source-level balances without guessed enrichment", async () => {
    const result = await run({ condition: "ENTITY_REGISTRY" });
    expect(result.totalOutstandingMinor).toBe(254500000);
    expect(result.rows).toHaveLength(4);
    expect(
      result.rows.every(
        (r) => r.contacts.value === null && r.deals.value === null && r.interactions.value === null,
      ),
    ).toBe(true);
    expect(
      result.trace.some((s) => ["Business Contacts", "Deals", "ShopTalk"].includes(s.service)),
    ).toBe(false);
  });
  it("AC2A-25/26 trace corresponds to actual batch calls and shares the request correlation", async () => {
    const resolve = vi.spyOn(api.entityRegistry, "resolve"),
      deals = vi.spyOn(api.deals, "getOpenDeals"),
      contacts = vi.spyOn(api.businessContacts, "getOrganisationContexts"),
      interactions = vi.spyOn(api.shopTalk, "getInteractions");
    const result = await run();
    expect(resolve).toHaveBeenCalledTimes(1);
    for (const spy of [deals, contacts, interactions]) expect(spy).toHaveBeenCalledTimes(1);
    expect(deals.mock.calls[0]?.[0].organisationIds).toEqual(["ORG-001"]);
    expect(result.trace.every((s) => s.correlationId === result.correlationId)).toBe(true);
    expect(result.trace.filter((s) => s.service === "Deals")).toHaveLength(deals.mock.calls.length);
    expect(result.trace.find((s) => s.service === "Tally")?.resultCount).toBe(4);
    expect(JSON.stringify(result)).not.toContain("Confidential negotiation strategy");
  });
  it("Explicit shared-contact organisation context excludes future and private interactions", async () => {
    await mapDelta();
    const result = await run();
    const abc = result.rows.find((r) => r.name === "ABC Industries Pvt Ltd")!,
      delta = result.rows.find((r) => r.name === "Delta Engineering")!;
    expect(abc.interactions.value?.[0]?.at).toBe("2026-12-27T11:00:00+05:30");
    expect(delta.interactions.value?.[0]?.at).toBe("2026-12-29T11:00:00+05:30");
    expect(
      abc.interactions.value?.every(
        (i) => i.organisationId === "ORG-001" && i.visibility === "BUSINESS",
      ),
    ).toBe(true);
    expect(
      delta.interactions.value?.every(
        (i) => i.organisationId === "ORG-003" && i.visibility === "BUSINESS",
      ),
    ).toBe(true);
  });
  it("AC2A-27 internal developer can execute demo but cannot read or mutate ordinary tenant records", async () => {
    expect((await api.intelligence.getScenarios()).data).toHaveLength(2);
    expect((await run()).totalOutstandingMinor).toBe(254500000);
    await expect(api.entityRegistry.listEntities({})).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    await expect(
      api.tally.getReceivables({ companyId: INPUT.companyId, asOf: DEFAULT_NOW }),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await api.simulation.switchContext({ userId: "user-admin" });
    await expect(api.intelligence.run(INPUT)).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await api.simulation.switchContext({ userId: "user-viewer" });
    await expect(api.intelligence.getScenarios()).rejects.toMatchObject({ code: "ACCESS_DENIED" });
  });
  it("Cross-tenant company selection is rejected, while Coastal uses only its own native references", async () => {
    await expect(run({ companyId: "COASTAL-BOOK" })).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    const result = await run({ tenantId: "tenant-coastal", companyId: "COASTAL-BOOK" });
    expect(result.totalOutstandingMinor).toBe(254500000);
    expect(result.rows.every((r) => r.ledgers.every((l) => l.tenantId === "tenant-coastal"))).toBe(
      true,
    );
    expect(result.rows[0]?.contacts.value?.organisation.tenantId).toBe("tenant-coastal");
    expect(JSON.stringify(result)).not.toContain("ent-sun-");
  });
  it("Changing tenant or persona invalidates an in-flight intelligence execution", async () => {
    await api.simulation.updateSettings({ latencyMs: 50 });
    const pending = run().then(
      () => "unexpected",
      (e: unknown) => e,
    );
    await api.simulation.switchContext({ userId: "user-admin" });
    expect(await pending).toMatchObject({ code: "CONTEXT_CHANGED" });
  });
  it("Verified provisional registry identity preserves financial aggregation without invented native CRM", async () => {
    const source = await ledger("LED-502");
    const entity = (
      await api.entityRegistry.registerProvisional({
        sourceRecordId: source.record.id,
        entityTypeCode: "ORGANISATION",
        displayName: "Provisional Delta",
        reason: "Missing native master reference",
      })
    ).data.entity;
    await api.entityMapping.establishManual({
      sourceRecordId: source.record.id,
      entityId: entity.id,
      concurrencyToken: source.concurrencyToken,
      reason: "Verified isolated registry identity",
    });
    await api.simulation.switchContext({ userId: "user-developer" });
    const result = await run(),
      row = result.rows.find((r) => r.entityInternalId === entity.id)!;
    expect(row.outstandingMinor).toBe(42000000);
    expect(row.organisationId).toBeNull();
    expect(row.contacts.state).toBe("NO_NATIVE_REFERENCE");
    expect(row.contacts.value).toBeNull();
  });
});
describe("Persistent additive migration", () => {
  it("AC2A-03 v2 data and settled decisions survive extension without resetting or reseeding changed mappings", async () => {
    const dataset = createDemoDataset();
    dataset.sourceInstances = dataset.sourceInstances.filter((i) => i.provider !== "TALLY");
    dataset.sourceRecords = dataset.sourceRecords.filter((r) => !r.id.startsWith("src-2a-"));
    dataset.entities = dataset.entities.filter((e) => !e.id.startsWith("ent-2a-"));
    dataset.mappings = dataset.mappings.filter((m) => !m.id.startsWith("map-2a-"));
    dataset.mappingEvents = dataset.mappingEvents.filter((e) => !e.eventId.startsWith("evt-2a-"));
    dataset.users = dataset.users.filter((u) => !u.id.startsWith("demo-"));
    dataset.tallyLedgers = [];
    dataset.invoices = [];
    dataset.deals = [];
    dataset.interactions = [];
    dataset.contactRelationships = [];
    dataset.accountAssignments = [];
    dataset.entityTypes = dataset.entityTypes.map((t) => ({
      ...t,
      supportedSourceTypes: t.supportedSourceTypes.filter((s) => s !== "CUSTOMER_LEDGER"),
    }));
    const prior = structuredClone(
      [dataset.entities, dataset.mappings, dataset.mappingEvents].map((rows) =>
        [...rows].sort((a, b) =>
          ("eventId" in a ? a.eventId : a.id).localeCompare("eventId" in b ? b.eventId : b.id),
        ),
      ),
    );
    await driver.mutate(STORE_NAMES, (tx) => writeDataset(tx, dataset, 2));
    expect(await initialiseStorage(driver, createDemoDataset)).toBe(3);
    expect(
      await driver.read(["entities", "mappings", "mappingEvents"], (tx) =>
        [
          tx.all("entities").filter((e) => !e.id.startsWith("ent-2a-")),
          tx.all("mappings").filter((m) => !m.id.startsWith("map-2a-")),
          tx.all("mappingEvents").filter((e) => !e.eventId.startsWith("evt-2a-")),
        ].map((rows) =>
          [...rows].sort((a, b) =>
            ("eventId" in a ? a.eventId : a.id).localeCompare("eventId" in b ? b.eventId : b.id),
          ),
        ),
      ),
    ).toEqual(prior);
    await driver.mutate(["mappings"], (tx) => {
      const mapping = tx.all("mappings").find((m) => m.id.includes("LED-401"))!;
      tx.put("mappings", { ...mapping, mappingStatus: "REJECTED", revision: 2 });
    });
    await initialiseStorage(driver, createDemoDataset);
    await driver.mutate(STORE_NAMES, appendFinancialDemo);
    expect(
      await driver.read(
        ["mappings"],
        (tx) => tx.all("mappings").find((m) => m.id.includes("LED-401"))?.mappingStatus,
      ),
    ).toBe("REJECTED");
  });
  it("Mapping changes survive reopening IndexedDB and the localStorage fallback", async () => {
    await confirmSunrise();
    driver.close();
    driver = await IndexedDbDriver.open("financial", factory);
    api = await createSimulatedServices(driver);
    expect((await run()).rows.find((r) => r.name === "Sunrise Enterprises")?.contacts.state).toBe(
      "AVAILABLE",
    );
    localStorage.clear();
    const fallback = await createSimulatedServices(
      new LocalStorageDriver("financial-fallback", localStorage),
    );
    await fallback.simulation.switchContext({ userId: "user-developer" });
    await fallback.simulation.updateSettings({ latencyMs: 0 });
    expect((await fallback.intelligence.run(INPUT)).data.totalOutstandingMinor).toBe(254500000);
  });
  it("AC2A-30 protected reference is still available through the existing service", async () => {
    expect((await api.implementationReference.getReference()).data.markdown).toContain("Phase 2A");
  });
});
