import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Services } from "@/contracts/services";
import type { BusinessPersona, IntelligenceInput, Interaction } from "@/domain/financial";
import { createSimulatedServices } from "@/simulation";
import { SimulationRuntime } from "@/simulation/runtime";
import { DEFAULT_NOW } from "@/simulation/seed/dataset";
import { IndexedDbDriver } from "@/simulation/storage/indexeddb-driver";
let api: Services;
let driver: IndexedDbDriver;
const INPUT: IntelligenceInput = {
  tenantId: "tenant-sunrise",
  companyId: "SUNRISE-BOOK",
  persona: "SALES_MANAGER",
  questionId: "FI-04",
  asOf: DEFAULT_NOW,
  mode: "ENRICHED",
  condition: "NORMAL",
};
const run = async (patch: Partial<IntelligenceInput> = {}) =>
  (await api.intelligence.run({ ...INPUT, ...patch })).data;
beforeEach(async () => {
  driver = await IndexedDbDriver.open("corrections", new IDBFactory());
  api = await createSimulatedServices(driver);
  await api.simulation.switchContext({ userId: "user-developer" });
  await api.simulation.updateSettings({ latencyMs: 0 });
});
afterEach(() => driver.close());
async function interactions(visible: string | null, hidden: string | null) {
  await driver.mutate(["interactions"], (tx) => {
    tx.clear("interactions");
    const add = (id: string, at: string, team: string) => {
      const record: Interaction = {
        id,
        tenantId: INPUT.tenantId,
        organisationId: "ORG-001",
        contactPersonId: null,
        at,
        team,
        type: "Call",
        summary: id,
        userId: "synthetic-restricted-user",
        visibility: "BUSINESS",
      };
      tx.add("interactions", record);
    };
    if (visible) add("visible-record", visible, "sales-west");
    if (hidden) add("hidden-record", hidden, "confidential-team");
  });
}
async function delegated<T>(
  fn: (services: Services, options: import("@/contracts/api").RequestOptions) => Promise<T>,
  persona: BusinessPersona = "SALES_MANAGER",
) {
  // Capture the actual context issued by the service composition, not a forged handle.
  const original = api.entityRegistry.resolve;
  let result: T | undefined;
  api.entityRegistry.resolve = async (input, options) => {
    if (!options?.upstream?.demonstration) throw new Error("Missing actual delegation");
    api.entityRegistry.resolve = original;
    result = await fn(api, options);
    return original(input, options);
  };
  try {
    await run({ questionId: "FI-05", persona });
  } finally {
    api.entityRegistry.resolve = original;
  }
  if (result === undefined) throw new Error("Delegation was not exercised");
  return result;
}
async function remap() {
  await api.simulation.switchContext({ userId: "user-admin" });
  const source = (
    await api.entityMapping.listMappings({ instanceId: "TALLY-001", search: "LED-342" })
  ).data.items[0]!;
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
    reason: "Administrator correction of the ledger association",
  });
  await api.simulation.switchContext({ userId: "user-developer" });
  return delta.entity;
}
describe("K01 permission scope versus completeness", () => {
  it("T01 old visible contact and recent hidden contact are unassessed, excluded from subtotal", async () => {
    await interactions("2026-11-15T10:00:00+05:30", "2026-12-29T10:00:00+05:30");
    const result = await run();
    expect(result.rows[0]?.assessment).toBe("UNASSESSED");
    expect(result.unassessedCount).toBe(1);
    expect(result.questionOutstandingMinor).toBe(0);
    expect(result.totalOutstandingMinor).toBe(125000000);
    expect(JSON.stringify(result)).not.toContain("hidden-record");
    expect(result.qualifications).toContain(
      "Recent contact cannot be established from the interaction history available within your scope.",
    );
  });
  it("T02 only hidden recent contact cannot prove absence or disclose records", async () => {
    await interactions(null, "2026-12-29T10:00:00+05:30");
    const result = await run();
    expect(result.rows[0]?.interactions.value).toEqual([]);
    expect(result.rows[0]?.assessment).toBe("UNASSESSED");
    expect(JSON.stringify(result)).not.toContain("hidden-record");
    expect(JSON.stringify(result)).not.toContain("confidential-team");
    expect(JSON.stringify(result)).not.toContain("synthetic-restricted-user");
  });
  it("T03 FI-02 and FI-05 expose only latest visible contact with scope qualifications", async () => {
    await interactions("2026-11-15T10:00:00+05:30", "2026-12-29T10:00:00+05:30");
    for (const questionId of ["FI-02", "FI-05"] as const) {
      const result = await run({ questionId });
      expect(result.rows[0]?.interactions.completeness).toBe("LIMITED");
      expect(result.rows[0]?.interactions.value?.[0]?.at).toBe("2026-11-15T10:00:00+05:30");
      expect(
        result.qualifications.some((q) => q.startsWith("ShopTalk: Limited visible information")),
      ).toBe(true);
      expect(JSON.stringify(result)).not.toContain("2026-12-29T10:00:00+05:30");
    }
  });
  it("T04 identical limited scope qualifies identically with or without hidden records", async () => {
    await interactions(null, "2026-12-29T10:00:00+05:30");
    const hidden = await run();
    await interactions(null, null);
    const absent = await run();
    expect(absent.qualifications).toEqual(hidden.qualifications);
    expect(absent.rows).toEqual(hidden.rows);
    expect(absent.unassessedCount).toBe(hidden.unassessedCount);
  });
  it("T05 complete business history with old or no contact justifies no-contact match", async () => {
    for (const at of ["2026-11-15T10:00:00+05:30", null]) {
      await interactions(at, null);
      const result = await run({ persona: "BUSINESS_OWNER" });
      const abc = result.rows.find((r) => r.name === "ABC Industries Pvt Ltd")!;
      expect(abc.interactions.completeness).toBe("COMPLETE");
      expect(abc.assessment).toBe("MATCH");
      expect(result.questionOutstandingMinor).toBe(125000000);
    }
  });
  it("T06 exactly 30 days is recent, including for limited scope", async () => {
    await interactions("2026-11-30T10:00:00+05:30", null);
    for (const persona of ["BUSINESS_OWNER", "SALES_MANAGER"] as const) {
      const result = await run({ persona });
      expect(result.rows.some((r) => r.ledgers.some((l) => l.ledgerId === "LED-342"))).toBe(false);
      expect(result.questionOutstandingMinor).toBe(0);
    }
  });
  it("T07 other-team deals leave limited zero unassessed; complete zero is a non-match", async () => {
    await driver.mutate(["deals"], (tx) => {
      for (const d of tx.all("deals")) tx.put("deals", { ...d, team: "confidential-team" });
    });
    const result = await run({ questionId: "FI-03" });
    expect(result.rows[0]?.assessment).toBe("UNASSESSED");
    expect(result.rows[0]?.deals.value).toEqual([]);
    expect(result.unassessedCount).toBe(1);
    expect(result.questionOutstandingMinor).toBe(0);
    expect(JSON.stringify(result)).not.toContain("confidential-team");
    await driver.mutate(["deals"], (tx) => tx.clear("deals"));
    const full = await run({ questionId: "FI-03", persona: "BUSINESS_OWNER" });
    expect(full.rows.some((r) => r.name === "ABC Industries Pvt Ltd")).toBe(false);
    expect(full.unassessedCount).toBe(2); // two unresolved ledgers, not ABC
  });
  it("T08 ShopTalk/Deals failures and denied capabilities remain unassessed, not zero matches", async () => {
    for (const [questionId, condition] of [
      ["FI-04", "SHOPTALK"],
      ["FI-03", "DEALS"],
    ] as const) {
      const result = await run({ questionId, condition });
      expect(result.rows[0]?.assessment).toBe("UNASSESSED");
      expect(result.unassessedCount).toBe(1);
      expect(result.totalOutstandingMinor).toBe(125000000);
      expect(result.rows[0]?.[condition === "DEALS" ? "deals" : "interactions"].state).toBe(
        "UNAVAILABLE",
      );
      const denied = await run({ questionId, persona: "ACCOUNTANT" });
      expect(denied.rows.every((r) => r.assessment === "UNASSESSED")).toBe(true);
    }
  });
  it("Limited accounting contacts are qualified even when no permitted contact exists", async () => {
    await driver.mutate(["contactRelationships"], (tx) => {
      for (const r of tx.all("contactRelationships"))
        tx.put("contactRelationships", { ...r, accounting: false });
    });
    const result = await run({ questionId: "FI-05", persona: "ACCOUNTANT" });
    expect(result.rows[0]?.contacts.completeness).toBe("LIMITED");
    expect(result.rows[0]?.contacts.value?.contacts).toEqual([]);
    expect(result.qualifications.some((q) => q.startsWith("Business Contacts: Limited"))).toBe(
      true,
    );
  });
});
describe("K02 actual delegated identity scope", () => {
  it("T09 actual Sales Manager registry search and counts exclude unauthorised identity", async () => {
    const delta = await delegated(
      async (s, options) =>
        (await s.entityRegistry.listEntities({ search: "Delta Engineering" }, options)).data,
    );
    expect(delta.total).toBe(0);
    expect(delta.items).toEqual([]);
    const all = await delegated(
      async (s, options) => (await s.entityRegistry.listEntities({}, options)).data,
    );
    expect(all.total).toBe(1);
    expect(all.items[0]?.entity.displayName).toBe("ABC Industries Pvt Ltd");
  });
  it("T10 administrator remap preserves independent ledger amounts without confidential grouping", async () => {
    const delta = await remap();
    const result = await run({ questionId: "FI-05" });
    expect(result.totalOutstandingMinor).toBe(125000000);
    expect(result.rows).toHaveLength(2);
    const ledger = result.rows.find((r) => r.ledgers.some((l) => l.ledgerId === "LED-342"))!;
    expect(ledger.outstandingMinor).toBe(80000000);
    expect(ledger.key).toBe(`ledger:${ledger.ledgers[0]!.id}`);
    expect(ledger.entityInternalId).toBeNull();
    expect(ledger.entityDisplayId).toBeNull();
    expect(ledger.organisationId).toBeNull();
    expect(ledger.contacts.state).toBe("RESTRICTED");
    expect(ledger.deals.value).toBeNull();
    expect(ledger.interactions.value).toBeNull();
    expect(JSON.stringify(result)).not.toContain(delta.id);
  });
  it("T11 complete serialised response, batch resolution and traces contain no restricted identity", async () => {
    const delta = await remap();
    for (const questionId of ["FI-03", "FI-04", "FI-05"] as const) {
      const raw = JSON.stringify(await run({ questionId }));
      for (const value of [
        delta.id,
        delta.displayId,
        "Delta Engineering",
        "ORG-003",
        `entity:${delta.id}`,
        "180000000",
      ])
        expect(raw).not.toContain(value);
    }
    const response = await delegated(
      async (s, options) =>
        (
          await s.entityRegistry.resolve(
            {
              sourceInstanceId: "TALLY-001",
              namespace: "SUNRISE-BOOK",
              sourceObjectType: "CUSTOMER_LEDGER",
              sourceRecordIds: ["LED-342", "LED-502"],
            },
            options,
          )
        ).data,
    );
    expect(
      response.results.every(
        (r) =>
          r.resolutionStatus === "RESTRICTED" && r.entityInternalId === null && r.entityId === null,
      ),
    ).toBe(true);
    await delegated(async (s, options) => {
      await expect(s.entityRegistry.getEntity(delta.id, options)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
      await expect(s.entityRegistry.getNativeDetails(delta.id, options)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
      await expect(s.entityRegistry.getEntityMappings(delta.id, options)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
      return true;
    });
  });
  it("T12 full-scope business resolution and operational administration remain available", async () => {
    const delta = await remap();
    const result = await run({ questionId: "FI-05", persona: "BUSINESS_OWNER" });
    const row = result.rows.find((r) => r.entityInternalId === delta.id)!;
    expect(row.name).toBe("Delta Engineering");
    expect(row.deals.value?.reduce((n, d) => n + d.valueMinor, 0)).toBe(180000000);
    expect(result.totalOutstandingMinor).toBe(254500000);
    await api.simulation.switchContext({ userId: "user-admin" });
    expect((await api.entityRegistry.getEntity(delta.id)).data.entity.id).toBe(delta.id);
  });
  it("T13 delegated reads isolate tenants and writes remain denied with actual context", async () => {
    await delegated(async (s, options) => {
      await expect(s.entityRegistry.getEntity("ent-coastal-org-0", options)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      await expect(
        s.entityRegistry.registerProvisional(
          {
            sourceRecordId: "unknown",
            entityTypeCode: "ORGANISATION",
            displayName: "No write",
            reason: "Test",
          },
          options,
        ),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
      return true;
    }, "BUSINESS_OWNER");
    const runtime = new SimulationRuntime(driver);
    await expect(
      runtime.call(undefined, async (actor) => {
        const opts = await runtime.demonstration(
          actor,
          INPUT.tenantId,
          "BUSINESS_OWNER",
          INPUT.asOf,
          "NORMAL",
        );
        return runtime.commit(opts.upstream!, ["deals"], (tx) => tx.clear("deals"));
      }),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    const coastal = await run({
      questionId: "FI-05",
      tenantId: "tenant-coastal",
      companyId: "COASTAL-BOOK",
    });
    expect(coastal.rows.every((r) => r.ledgers.every((l) => l.tenantId === "tenant-coastal"))).toBe(
      true,
    );
  });
});
async function openDeals(asOf: string) {
  return delegated(
    async (s, options) =>
      (await s.deals.getOpenDeals({ organisationIds: ["ORG-001"], asOf }, options)).data,
    "BUSINESS_OWNER",
  );
}
describe("K03 historical deal effective intervals", () => {
  it("T14 existing 6,00,000 opportunity included on 20 October despite current closed status", async () => {
    const result = await openDeals("2026-10-20T10:00:00+05:30");
    expect(result.records.some((d) => d.status === "WON" && d.valueMinor === 60000000)).toBe(true);
  });
  it("T15 historical deal included immediately before exclusive closing instant", async () => {
    expect(
      (await openDeals("2026-11-01T09:59:59.999+05:30")).records.some((d) => d.status === "WON"),
    ).toBe(true);
  });
  it("T16 closing instant and immediately afterwards exclude closed deals", async () => {
    for (const at of ["2026-11-01T10:00:00+05:30", "2026-11-01T10:00:00.001+05:30"])
      expect((await openDeals(at)).records.every((d) => d.status === "OPEN")).toBe(true);
  });
  it("T17 opening is inclusive; before opening and unknown closed intervals are excluded", async () => {
    expect((await openDeals("2026-06-01T09:59:59.999+05:30")).records).toEqual([]);
    expect(
      (await openDeals("2026-06-01T10:00:00+05:30")).records.some((d) => d.status === "WON"),
    ).toBe(true);
    await driver.mutate(["deals"], (tx) => {
      for (const d of tx.all("deals"))
        if (d.status !== "OPEN") tx.put("deals", { ...d, closedAt: null });
    });
    expect(
      (await openDeals("2026-10-20T10:00:00+05:30")).records.every((d) => d.status === "OPEN"),
    ).toBe(true);
  });
  it("T18 current 45,00,000 deals and 25,45,000 receivables remain unchanged", async () => {
    expect((await openDeals(DEFAULT_NOW)).records.reduce((n, d) => n + d.valueMinor, 0)).toBe(
      450000000,
    );
    const result = await run({ questionId: "FI-05", persona: "BUSINESS_OWNER" });
    expect(result.totalOutstandingMinor).toBe(254500000);
    expect(result.rows[0]?.outstandingMinor).toBe(125000000);
  });
});
