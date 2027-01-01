import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Services } from "@/contracts/services";
import type { WorkforceInput } from "@/domain/workforce";
import { createSimulatedServices } from "@/simulation";
import { DEFAULT_NOW, createDemoDataset } from "@/simulation/seed/dataset";
import { IndexedDbDriver } from "@/simulation/storage/indexeddb-driver";
import { initialiseStorage, writeDataset } from "@/simulation/storage/migrations";
import { STORE_NAMES } from "@/simulation/storage/schema";
let api: Services, driver: IndexedDbDriver;
const INPUT: WorkforceInput = {
  tenantId: "tenant-sunrise",
  persona: "BUSINESS_OWNER",
  asOf: DEFAULT_NOW,
  questionId: "WI-01",
  condition: "NORMAL",
};
const run = async (p: Partial<WorkforceInput> = {}) =>
  (await api.workforceIntelligence.run({ ...INPUT, ...p })).data;
const stored = () =>
  driver.read(["mappings", "mappingEvents"], (tx) => ({
    mappings: structuredClone(tx.all("mappings")),
    events: structuredClone(tx.all("mappingEvents")),
  }));
beforeEach(async () => {
  driver = await IndexedDbDriver.open("workforce", new IDBFactory());
  api = await createSimulatedServices(driver);
  await api.simulation.switchContext({ userId: "user-developer" });
  await api.simulation.updateSettings({ latencyMs: 0 });
});
afterEach(() => {
  driver.close();
  vi.restoreAllMocks();
});
async function confirmRamesh() {
  await api.simulation.switchContext({ userId: "user-admin" });
  const source = (await api.entityMapping.listMappings({ instanceId: "ESSL-001", search: "00872" }))
    .data.items[0]!;
  const mapping = source.pending[0]?.mapping;
  if (!mapping) throw new Error("Missing suggestion");
  await api.entityMapping.confirm({
    mappingId: mapping.id,
    expectedRevision: mapping.revision,
    effectiveFrom: "2026-12-30T09:00:00+05:30",
    reason: "Reviewed mobile and department evidence against Team Management",
  });
  await api.simulation.switchContext({ userId: "user-developer" });
}
describe("Phase 2B workforce acceptance", () => {
  it("W01 verified punch resolves to authoritative Priya identity", async () => {
    const r = await run();
    expect(r.rows.find((r) => r.member.memberId === "TM-288")?.member.name).toBe("Priya Sharma");
    expect(r.rows.find((r) => r.member.memberId === "TM-288")?.checkIn).toBe(
      "2026-12-30T09:05:00+05:30",
    );
  });
  it("W02 multiple punches count a member once", async () => {
    const r = await run();
    expect(r.rows.filter((r) => r.member.memberId === "TM-288")).toHaveLength(1);
    expect(r.matchedCount).toBe(2);
  });
  it("W03 equal IDs across different source instances resolve independently", async () => {
    await driver.mutate(
      ["sourceRecords", "mappings", "esslEmployees", "attendancePunches"],
      (tx) => {
        const record = tx
          .all("sourceRecords")
          .find((r) => r.sourceInstanceId === "ESSL-002" && r.sourceRecordId === "01003")!;
        tx.add("sourceRecords", { ...record, id: "duplicate-source", sourceRecordId: "00873" });
        const m = tx.all("mappings").find((m) => m.sourceRecordId === record.id)!;
        tx.add("mappings", { ...m, id: "duplicate-map", sourceRecordId: "duplicate-source" });
        const e = tx
          .all("esslEmployees")
          .find((e) => e.sourceInstanceId === "ESSL-002" && e.employeeCode === "01003")!;
        tx.add("esslEmployees", { ...e, id: "duplicate-employee", employeeCode: "00873" });
        const p = tx.all("attendancePunches")[0]!;
        tx.add("attendancePunches", {
          ...p,
          id: "duplicate-punch",
          tenantId: record.tenantId,
          sourceInstanceId: "ESSL-002",
          namespace: record.namespace,
          sourceRecordId: "00873",
          at: "2026-12-30T08:45:00+05:30",
        });
      },
    );
    const r = await run();
    expect(r.unresolved.filter((u) => u.punch.id === "duplicate-punch")).toEqual([]);
    expect(r.rows.find((r) => r.member.memberId === "TM-298")?.checkIn).toBe(
      "2026-12-30T08:45:00+05:30",
    );
    expect(r.rows.find((r) => r.member.memberId === "TM-288")?.checkIn).toBe(
      "2026-12-30T09:05:00+05:30",
    );
  });
  it("W04 suggested, conflicting and unmapped punches never establish attendance", async () => {
    const r = await run();
    expect(r.rows.some((r) => ["TM-287", "TM-289", "TM-290"].includes(r.member.memberId))).toBe(
      false,
    );
    expect(r.unresolved.map((u) => u.reason)).toEqual([
      "Suggested identity is not verified",
      "Conflicting identity evidence",
      "External identity unresolved",
    ]);
    expect(r.unresolved.every((u) => !("member" in u))).toBe(true);
  });
  it("W05 authorised mapping confirmation changes applicable results", async () => {
    expect((await run()).rows.some((r) => r.member.memberId === "TM-287")).toBe(false);
    await confirmRamesh();
    expect((await run()).rows.find((r) => r.member.memberId === "TM-287")?.outcome).toBe(
      "CHECKED_IN",
    );
  });
  it("W06 later mapping deactivation preserves punch-time history", async () => {
    await api.simulation.switchContext({ userId: "user-admin" });
    const source = (
      await api.entityMapping.listMappings({ instanceId: "ESSL-001", search: "00873" })
    ).data.items[0]!;
    const m = source.linked!.mapping;
    await api.entityMapping.deactivate({
      mappingId: m.id,
      expectedRevision: m.revision,
      effectiveUntil: "2026-12-30T09:15:00+05:30",
      reason: "End of external association after first punch",
    });
    await api.simulation.switchContext({ userId: "user-developer" });
    const r = await run();
    expect(r.rows.find((r) => r.member.memberId === "TM-288")?.checkIn).toBe(
      "2026-12-30T09:05:00+05:30",
    );
    expect(r.unresolved.some((u) => u.punch.at === "2026-12-30T09:20:00+05:30")).toBe(true);
  });
  it("W06b later reassignment preserves earlier employee attribution", async () => {
    await api.simulation.switchContext({ userId: "user-admin" });
    const source = (
      await api.entityMapping.listMappings({ instanceId: "ESSL-001", search: "00873" })
    ).data.items[0]!;
    const target = (
      await api.entityRegistry.listEntities({ entityType: "TEAM_MEMBER", search: "TM-289" })
    ).data.items[0]!;
    await api.entityMapping.establishManual({
      sourceRecordId: source.record.id,
      entityId: target.entity.id,
      concurrencyToken: source.concurrencyToken,
      replaceVerified: true,
      effectiveFrom: "2026-12-30T09:15:00+05:30",
      reason: "Explicit administrator correction with historical interval",
    });
    await api.simulation.switchContext({ userId: "user-developer" });
    const r = await run();
    expect(r.rows.find((r) => r.member.memberId === "TM-288")?.checkIn).toBe(
      "2026-12-30T09:05:00+05:30",
    );
    expect(r.rows.find((r) => r.member.memberId === "TM-289")?.checkIn).toBe(
      "2026-12-30T09:20:00+05:30",
    );
  });
  it("W07 approved leave and off-site explanations are distinguished from missing check-in", async () => {
    const r = await run({ questionId: "WI-03" });
    expect(r.rows.find((r) => r.member.memberId === "TM-274")?.outcome).toBe("APPROVED_LEAVE");
    expect(r.rows.find((r) => r.member.memberId === "TM-295")?.outcome).toBe("APPROVED_OFF_SITE");
    expect(JSON.stringify(r)).not.toContain("Confidential medical");
  });
  it("W08 future shift and weekly off are excluded", async () => {
    const r = await run({ questionId: "WI-02" });
    expect(r.rows.some((r) => ["TM-299", "TM-300"].includes(r.member.memberId))).toBe(false);
  });
  it.each(["ESSL", "ESSL_STALE"] as const)(
    "W09 %s coverage prevents unsupported negatives",
    async (condition) => {
      const r = await run({ questionId: "WI-02", condition });
      expect(r.rows.length).toBeGreaterThan(0);
      expect(r.rows.every((r) => r.outcome === "UNASSESSED")).toBe(true);
    },
  );
  it("W10 missing leave evidence prevents unexplained absence conclusion", async () => {
    const r = await run({ questionId: "WI-03", condition: "LEAVE" });
    expect(r.rows.some((r) => r.outcome === "UNEXPLAINED_MISSING")).toBe(false);
    expect(r.rows.find((r) => r.member.memberId === "TM-274")?.outcome).toBe("UNASSESSED");
  });
  it("W11 native WI-04 works with eSSL and Registry down and calls neither", async () => {
    const e = vi.spyOn(api.essl, "getPunches"),
      resolve = vi.spyOn(api.entityRegistry, "resolve"),
      get = vi.spyOn(api.entityRegistry, "getEntity");
    const r = await run({ questionId: "WI-04", condition: "NATIVE_ONLY" });
    expect(r.rows[0]?.member.memberId).toBe("TM-274");
    expect(r.rows[0]?.tasks[0]?.priority).toBe("CRITICAL");
    expect(r.status).toBe("COMPLETE");
    expect(e).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
    expect(r.trace.map((s) => s.service)).toEqual([
      "Access Control",
      "Team Management",
      "Attendance & Leave",
      "Tasks & Calendar",
    ]);
  });
  it("W12 manager sees only authorised direct reports, excluding unpermitted Karthika", async () => {
    const r = await run({ questionId: "WI-05", persona: "WORKFORCE_MANAGER" });
    expect(r.rows.length).toBeGreaterThan(0);
    expect(r.rows.every((r) => r.member.managerId === "TM-272")).toBe(true);
    expect(JSON.stringify(r)).not.toContain("Karthika");
    expect(JSON.stringify(r)).not.toContain("TM-293");
    expect(JSON.stringify(r)).not.toContain("Priya");
  });
  it("W13 self-only scope leaks no other identities in rows, counts, metadata or trace", async () => {
    const r = await run({ persona: "WORKFORCE_EMPLOYEE" });
    expect(r.matchedCount).toBe(1);
    expect(r.rows.map((r) => r.member.memberId)).toEqual(["TM-288"]);
    for (const token of ["Ramesh", "Suresh", "TM-298", "00874", "Confidential medical"])
      expect(JSON.stringify(r)).not.toContain(token);
  });
  it("W13b hidden punches do not change limited answer or permitted trace counts", async () => {
    const before = await run({ persona: "WORKFORCE_EMPLOYEE" });
    await driver.mutate(["attendancePunches"], (tx) => {
      const p = tx.all("attendancePunches").find((p) => p.sourceRecordId === "00874")!;
      tx.add("attendancePunches", { ...p, id: "hidden-added", at: "2026-12-30T09:31:00+05:30" });
    });
    const after = await run({ persona: "WORKFORCE_EMPLOYEE" });
    expect(after.rows).toEqual(before.rows);
    expect(after.qualifications).toEqual(before.qualifications);
    expect(after.trace.map((s) => [s.service, s.resultCount, s.summary])).toEqual(
      before.trace.map((s) => [s.service, s.resultCount, s.summary]),
    );
  });
  it("W14 Access Control outage withholds all protected results", async () => {
    const r = await run({ condition: "ACCESS_CONTROL" });
    expect(r.status).toBe("UNAVAILABLE");
    expect(r.rows).toEqual([]);
    expect(r.unresolved).toEqual([]);
    expect(r.coverage).toEqual([]);
    expect(r.trace).toHaveLength(1);
  });
  it("W14b user without workforce permissions gets no identities or evidence", async () => {
    const r = await run({ persona: "ACCOUNTANT" });
    expect(r.status).toBe("RESTRICTED");
    expect(r.rows).toEqual([]);
    expect(r.trace).toHaveLength(1);
    expect(r.matchedCount).toBe(0);
  });
  it("W15 future punches excluded and local reporting date applied", async () => {
    const r = await run();
    expect(r.rows.some((r) => r.member.memberId === "TM-299")).toBe(false);
    expect(r.trace.some((t) => t.request["punchAt"] === "2026-12-30T14:05:00+05:30")).toBe(false);
    const next = await run({ asOf: "2026-12-31T10:00:00+05:30" });
    expect(next.rows).toEqual([]);
  });
  it("W16 epoch change discards an in-flight execution", async () => {
    const original = api.teamManagement.getWorkforceMembers;
    api.teamManagement.getWorkforceMembers = async (i, o) => {
      await api.simulation.switchContext({ userId: "user-viewer" });
      return original(i, o);
    };
    await expect(run()).rejects.toMatchObject({ code: "CONTEXT_CHANGED" });
  });
  it("W17 all questions are read-only with no mapping or successful audit writes", async () => {
    const before = await stored();
    for (const questionId of ["WI-01", "WI-02", "WI-03", "WI-04", "WI-05"] as const)
      await run({ questionId });
    expect(await stored()).toEqual(before);
  });
  it("W19 missing mapping coverage cannot establish a negative even with zero punches", async () => {
    await driver.mutate(["attendancePunches", "mappings"], (tx) => {
      tx.clear("attendancePunches");
      for (const m of tx.all("mappings"))
        if (m.sourceRecordId.includes("essl"))
          tx.put("mappings", { ...m, mappingStatus: "INACTIVE", effectiveUntil: m.effectiveFrom });
    });
    const r = await run({ questionId: "WI-02" });
    expect(r.rows.every((r) => r.outcome === "UNASSESSED")).toBe(true);
  });
  it("W20 complete verified coverage can establish missing, never confirmed absence", async () => {
    const r = await run({ questionId: "WI-02" });
    expect(r.rows.find((r) => r.member.memberId === "TM-295")?.outcome).toBe("MISSING_CHECK_IN");
    expect(JSON.stringify(r)).not.toContain("ABSENT");
  });
  it("W21 positive verified check-in survives another unavailable source", async () => {
    await driver.mutate(["attendanceCoverage"], (tx) => {
      const c = tx.get("attendanceCoverage", "wf-coverage-ESSL-002")!;
      tx.put("attendanceCoverage", { ...c, available: false });
    });
    const r = await run();
    expect(r.rows.some((r) => r.member.memberId === "TM-288")).toBe(true);
    expect(r.status).toBe("PARTIAL");
  });
  it("W22 missing schedule produces unassessed instead of unsupported conclusion", async () => {
    const r = await run({ questionId: "WI-03", condition: "ATTENDANCE_LEAVE" });
    expect(r.rows.every((r) => r.outcome === "UNASSESSED")).toBe(true);
  });
  it("W23 employment end and leave end use exclusive boundaries", async () => {
    await driver.mutate(["workforceEmployment", "workforceLeaves"], (tx) => {
      const e = tx
        .all("workforceEmployment")
        .find((e) => e.memberId === "TM-288" && e.tenantId === INPUT.tenantId)!;
      tx.put("workforceEmployment", { ...e, validUntil: DEFAULT_NOW });
      const l = tx.get("workforceLeaves", "wf-leave-tenant-sunrise")!;
      tx.put("workforceLeaves", { ...l, untilDate: "2026-12-30" });
    });
    expect((await run()).rows.some((r) => r.member.memberId === "TM-288")).toBe(false);
    expect((await run({ questionId: "WI-04" })).rows).toEqual([]);
  });
  it("W24 migration from v3 preserves identities, mappings and history without reset", async () => {
    const dataset = createDemoDataset();
    for (const name of [
      "workforceEmployment",
      "workforceGrants",
      "workforceSchedules",
      "workforceLeaves",
      "workforceExceptions",
      "workforceTasks",
      "attendancePunches",
      "attendanceCoverage",
    ] as const)
      dataset[name] = [];
    dataset.users = dataset.users.filter((u) => !u.id.startsWith("demo-workforce"));
    await driver.mutate(STORE_NAMES, (tx) => writeDataset(tx, dataset, 3));
    const before = await stored();
    expect(await initialiseStorage(driver, createDemoDataset)).toBe(4);
    expect(await stored()).toEqual(before);
    expect(
      (await driver.read(["workforceSchedules"], (tx) => tx.all("workforceSchedules"))).length,
    ).toBeGreaterThan(0);
  });
});

describe("Independent workforce entitlements and source coverage", () => {
  it("W25 an identity on another instance cannot prove missing attendance on the scheduled source", async () => {
    await driver.mutate(["workforceSchedules"], (tx) => {
      const schedule = tx
        .all("workforceSchedules")
        .find((s) => s.tenantId === INPUT.tenantId && s.memberId === "TM-295")!;
      tx.put("workforceSchedules", { ...schedule, sourceInstanceIds: ["ESSL-001"] });
    });
    const r = await run({ questionId: "WI-02" });
    expect(r.rows.find((r) => r.member.memberId === "TM-295")?.outcome).toBe("UNASSESSED");
  });
  it("W26 independently denied leave permissions prevent unexplained missing even when other services succeed", async () => {
    const evaluate = api.accessControl.evaluate;
    vi.spyOn(api.accessControl, "evaluate").mockImplementation(async (i, o) => {
      const response = await evaluate(i, o);
      return i.permission === "workforce.leave"
        ? {
            ...response,
            data: { allowed: false, reason: "Indicator permission withheld", scope: [] },
          }
        : response;
    });
    const r = await run({ questionId: "WI-03" });
    expect(r.rows.some((r) => r.outcome === "UNEXPLAINED_MISSING")).toBe(false);
    expect(
      r.trace.some((s) => s.service === "Attendance & Leave" && s.status === "RESTRICTED"),
    ).toBe(true);
    expect(JSON.stringify(r)).not.toContain("Confidential medical");
  });
  it("W27 plain upstream handles cannot impersonate a workforce delegation", async () => {
    await expect(
      api.essl.getPunches(
        { asOf: DEFAULT_NOW },
        {
          upstream: {
            tenantId: INPUT.tenantId,
            userId: "demo-business-owner",
            now: DEFAULT_NOW,
            epoch: 1,
            correlationId: "forged",
            demonstration: {
              condition: "NORMAL",
              organisationIds: [],
              workforce: { memberIds: null, externalKeys: null, managerId: null },
            },
          },
        },
      ),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
  });
  it("W28 reset demo data includes workforce seed and preserves the supported schema", async () => {
    await driver.mutate(["attendancePunches"], (tx) => tx.clear("attendancePunches"));
    const snapshot = await api.simulation.resetDemoData();
    expect(snapshot.schemaVersion).toBe(4);
    expect(
      (await driver.read(["attendancePunches"], (tx) => tx.all("attendancePunches"))).length,
    ).toBeGreaterThan(0);
  });
});

describe("Derived workforce identity safeguards", () => {
  it("W29 unverified native identity never establishes confirmed attendance", async () => {
    await driver.mutate(["entities"], (tx) => {
      const entity = tx
        .all("entities")
        .find(
          (e) =>
            e.tenantId === INPUT.tenantId && e.masterSourceReference?.sourceRecordId === "TM-288",
        )!;
      tx.put("entities", { ...entity, verificationStatus: "UNVERIFIED" });
    });
    expect((await run()).rows.some((r) => r.member.memberId === "TM-288")).toBe(false);
  });
  it("W30 hidden external mappings cannot change delegated identity metadata", async () => {
    const get = api.entityRegistry.getEntity;
    const counts: number[] = [];
    vi.spyOn(api.entityRegistry, "getEntity").mockImplementation(async (i, o) => {
      const reply = await get(i, o);
      counts.push(reply.data.verifiedSourceLinks);
      return reply;
    });
    await run({ persona: "WORKFORCE_EMPLOYEE" });
    const first = [...counts];
    counts.length = 0;
    await driver.mutate(["sourceRecords", "mappings"], (tx) => {
      const src = tx
        .all("sourceRecords")
        .find((r) => r.sourceInstanceId === "ESSL-001" && r.sourceRecordId === "00873")!;
      const mapping = tx.all("mappings").find((m) => m.sourceRecordId === src.id)!;
      tx.add("sourceRecords", { ...src, id: "hidden-source", sourceRecordId: "HIDDEN-999" });
      tx.add("mappings", { ...mapping, id: "hidden-mapping", sourceRecordId: "hidden-source" });
    });
    await run({ persona: "WORKFORCE_EMPLOYEE" });
    expect(counts).toEqual(first);
  });
  it("W31 complete evidence without approved explanations supports unexplained missing, not confirmed absence", async () => {
    await driver.mutate(["workforceExceptions"], (tx) => tx.clear("workforceExceptions"));
    const r = await run({ questionId: "WI-03" });
    expect(r.rows.find((r) => r.member.memberId === "TM-295")?.outcome).toBe("UNEXPLAINED_MISSING");
    expect(r.rows.find((r) => r.member.memberId === "TM-274")?.outcome).toBe("APPROVED_LEAVE");
  });
});
