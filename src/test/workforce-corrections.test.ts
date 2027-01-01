import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RequestOptions } from "@/contracts/api";
import type { Services } from "@/contracts/services";
import {
  externalKey,
  type AttendanceCoverage,
  type WorkforceInput,
  type WorkforcePersona,
  type WorkforceResult,
} from "@/domain/workforce";
import { createSimulatedServices } from "@/simulation";
import { DEFAULT_NOW } from "@/simulation/seed/dataset";
import { IndexedDbDriver } from "@/simulation/storage/indexeddb-driver";

let api: Services, driver: IndexedDbDriver;
const INPUT: WorkforceInput = {
  tenantId: "tenant-sunrise",
  persona: "BUSINESS_OWNER",
  asOf: DEFAULT_NOW,
  questionId: "WI-01",
  condition: "NORMAL",
};
const MANAGER = "wf-grant-tenant-sunrise-demo-workforce-manager";
const run = async (p: Partial<WorkforceInput> = {}) =>
  (await api.workforceIntelligence.run({ ...INPUT, ...p })).data;
const outcome = (r: WorkforceResult, memberId: string) =>
  r.rows.find((row) => row.member.memberId === memberId)?.outcome;
/** Everything a caller can read, except per-request timing and correlation. */
const comparable = (r: WorkforceResult) => ({
  ...r,
  correlationId: "",
  trace: r.trace.map((s) => ({ ...s, correlationId: "", durationMs: 0 })),
});

beforeEach(async () => {
  driver = await IndexedDbDriver.open("workforce-corrections", new IDBFactory());
  api = await createSimulatedServices(driver);
  await api.simulation.switchContext({ userId: "user-developer" });
  await api.simulation.updateSettings({ latencyMs: 0 });
});
afterEach(() => {
  driver.close();
  vi.restoreAllMocks();
});

/** Runs fn with the real context the platform issued for the persona. */
async function delegated<T>(persona: WorkforcePersona, fn: (o: RequestOptions) => Promise<T>) {
  const original = api.teamManagement.getWorkforceMembers;
  let value: { result: T } | undefined;
  const spy = vi
    .spyOn(api.teamManagement, "getWorkforceMembers")
    .mockImplementation(async (input, options) => {
      if (!options?.upstream?.demonstration?.workforce) throw new Error("Missing delegation");
      value = { result: await fn(options) };
      return original(input, options);
    });
  await run({ persona, questionId: "WI-04" });
  spy.mockRestore();
  if (!value) throw new Error("Delegated callback did not run");
  return value.result;
}

async function reassignFarahsCodeToMohammed() {
  await api.simulation.switchContext({ userId: "user-admin" });
  const source = (await api.entityMapping.listMappings({ instanceId: "ESSL-002", search: "01009" }))
    .data.items[0]!;
  const target = (
    await api.entityRegistry.listEntities({ entityType: "TEAM_MEMBER", search: "TM-274" })
  ).data.items[0]!;
  await api.entityMapping.establishManual({
    sourceRecordId: source.record.id,
    entityId: target.entity.id,
    concurrencyToken: source.concurrencyToken,
    replaceVerified: true,
    effectiveFrom: "2026-12-30T09:00:00+05:30",
    reason: "Device code reissued to another employee",
  });
  await api.simulation.switchContext({ userId: "user-developer" });
}
const punch = (code: string, at: string, sourceInstanceId = "ESSL-002") =>
  driver.mutate(["attendancePunches", "sourceInstances"], (tx) =>
    tx.add("attendancePunches", {
      id: `punch-${code}-${at}`,
      tenantId: INPUT.tenantId,
      sourceInstanceId,
      namespace: tx.get("sourceInstances", sourceInstanceId)!.companyOrNamespace,
      sourceObjectType: "EMPLOYEE",
      sourceRecordId: code,
      at: `2026-12-30T${at}:00+05:30`,
      kind: "IN",
    }),
  );
const grantManager = (...keys: string[]) =>
  driver.mutate(["workforceGrants"], (tx) => {
    const grant = tx.get("workforceGrants", MANAGER)!;
    tx.put("workforceGrants", { ...grant, externalKeys: [...(grant.externalKeys ?? []), ...keys] });
  });
const annexeCoverage = (change: Partial<AttendanceCoverage> | null) =>
  driver.mutate(["attendanceCoverage"], (tx) => {
    const coverage = tx.get("attendanceCoverage", "wf-coverage-ESSL-002")!;
    if (change) return tx.put("attendanceCoverage", { ...coverage, ...change });
    const others = tx.all("attendanceCoverage").filter((c) => c.id !== coverage.id);
    tx.clear("attendanceCoverage");
    for (const other of others) tx.add("attendanceCoverage", other);
  });

describe("B01 workforce grants are isolated", () => {
  it("mutating a scope response never widens the same issued context", async () => {
    const seen = await delegated("WORKFORCE_EMPLOYEE", async (o) => {
      const scope = (await api.accessControl.getWorkforceScope({ asOf: INPUT.asOf }, o)).data;
      (scope.memberIds as string[]).push("TM-298");
      (scope.externalKeys as string[]).push(externalKey("ESSL-002", "BANQUET-ANNEXE", "01003"));
      return {
        scope: (await api.accessControl.getWorkforceScope({ asOf: INPUT.asOf }, o)).data,
        schedules: (await api.attendanceLeave.getSchedules({ asOf: INPUT.asOf }, o)).data,
        punches: (await api.essl.getPunches({ asOf: INPUT.asOf }, o)).data.punches,
      };
    });
    expect(seen.scope.memberIds).toEqual(["TM-288"]);
    expect(seen.scope.externalKeys).toHaveLength(1);
    expect(seen.schedules.map((s) => s.memberId)).toEqual(["TM-288"]);
    expect([...new Set(seen.punches.map((p) => p.sourceRecordId))]).toEqual(["00873"]);
  });
  it("the grant held by an issued context is frozen", async () => {
    await delegated("WORKFORCE_EMPLOYEE", async (o) => {
      const grant = o.upstream!.demonstration!.workforce!;
      expect(() => (grant.memberIds as string[]).push("TM-298")).toThrow(TypeError);
      expect(() => (grant.externalKeys as string[]).push("x")).toThrow(TypeError);
    });
  });
});

describe("B02 delegated mapping disclosure is closed", () => {
  const hiddenMapping = () =>
    driver.mutate(["mappings", "entities"], (tx) => {
      const other = tx
        .all("entities")
        .find(
          (e) =>
            e.tenantId === INPUT.tenantId && e.masterSourceReference?.sourceRecordId === "TM-298",
        )!;
      const own = tx
        .all("mappings")
        .find((m) => m.sourceRecordId === "src-sun-essl-001-employee-00873")!;
      tx.add("mappings", {
        ...own,
        id: "restricted-mapping",
        canonicalEntityId: other.id,
        effectiveFrom: "2026-04-01T00:00:00+05:30",
        effectiveUntil: "2026-04-02T00:00:00+05:30",
        mappingStatus: "INACTIVE",
      });
    });
  it("listMappings, including its concurrency metadata, is refused", async () => {
    await hiddenMapping();
    await delegated("WORKFORCE_EMPLOYEE", (o) =>
      expect(api.entityMapping.listMappings({ search: "00873" }, o)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      }),
    );
  });
  it("getMapping is refused even when the restricted mapping ID is already known", async () => {
    await hiddenMapping();
    await delegated("WORKFORCE_EMPLOYEE", (o) =>
      expect(api.entityMapping.getMapping("restricted-mapping", o)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      }),
    );
  });
  it("compare is refused, while scoped resolve and getEntity still work", async () => {
    await delegated("WORKFORCE_EMPLOYEE", async (o) => {
      const found = (
        await api.entityRegistry.resolve(
          {
            sourceInstanceId: "ESSL-001",
            namespace: "MAIN-OFFICE",
            sourceObjectType: "EMPLOYEE",
            sourceRecordIds: ["00873"],
          },
          o,
        )
      ).data.results[0]!;
      expect(found.resolutionStatus).toBe("RESOLVED");
      const entity = (await api.entityRegistry.getEntity(found.entityInternalId!, o)).data;
      expect(entity.entity.displayName).toBe("Priya Sharma");
      await expect(
        api.entityMapping.compare("src-sun-essl-001-employee-00873", entity.entity.id, o),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    });
  });
  it("administrators still list and open mappings", async () => {
    await hiddenMapping();
    await api.simulation.switchContext({ userId: "user-admin" });
    const row = (await api.entityMapping.listMappings({ instanceId: "ESSL-001", search: "00873" }))
      .data.items[0]!;
    expect(row.concurrencyToken).toContain("restricted-mapping");
    expect((await api.entityMapping.getMapping("restricted-mapping")).data.id).toBe(
      "restricted-mapping",
    );
  });
});

describe("B03 incomplete association coverage never yields a missing check-in", () => {
  it("the owner sees the reassigned check-in", async () => {
    await reassignFarahsCodeToMohammed();
    await punch("01009", "09:01");
    const r = await run();
    expect(r.rows.find((row) => row.member.memberId === "TM-274")?.checkIn).toBe(
      "2026-12-30T09:01:00+05:30",
    );
  });
  it.each(["WI-02", "WI-05"] as const)(
    "%s: the manager gets the same neutral result with or without the hidden punch",
    async (questionId) => {
      await reassignFarahsCodeToMohammed();
      const before = await run({ questionId, persona: "WORKFORCE_MANAGER" });
      await punch("01009", "09:01");
      const after = await run({ questionId, persona: "WORKFORCE_MANAGER" });
      expect(outcome(before, "TM-274")).toBe("UNASSESSED");
      expect(comparable(after)).toEqual(comparable(before));
      for (const hidden of ["01009", "09:01", "TM-295", "Farah"])
        expect(JSON.stringify(after)).not.toContain(hidden);
    },
  );
  it("an association that ended earlier the same day still counts", async () => {
    await reassignFarahsCodeToMohammed();
    await driver.mutate(["mappings"], (tx) => {
      const m = tx
        .all("mappings")
        .find(
          (m) =>
            m.sourceRecordId === "src-sun-essl-002-employee-01009" &&
            m.effectiveFrom === "2026-12-30T09:00:00+05:30",
        )!;
      tx.put("mappings", {
        ...m,
        mappingStatus: "INACTIVE",
        effectiveUntil: "2026-12-30T09:30:00+05:30",
      });
    });
    const r = await run({ questionId: "WI-02", persona: "WORKFORCE_MANAGER" });
    expect(outcome(r, "TM-274")).toBe("UNASSESSED");
  });
  it("the manager's WI-01 list is qualified without naming what is hidden", async () => {
    await reassignFarahsCodeToMohammed();
    const r = await run({ persona: "WORKFORCE_MANAGER" });
    expect(r.status).toBe("PARTIAL");
    expect(outcome(r, "TM-298")).toBe("CHECKED_IN");
    expect(JSON.stringify(r)).not.toContain("01009");
  });
  it("the association operation reports only members inside the caller's scope", async () => {
    const reply = await delegated("WORKFORCE_EMPLOYEE", (o) =>
      api.entityRegistry.getWorkforceAssociationCoverage(
        { asOf: INPUT.asOf, memberIds: ["TM-288", "TM-274"] },
        o,
      ),
    );
    expect(reply.data.map((a) => a.memberId)).toEqual(["TM-288"]);
  });
});

describe("B04 coverage must match the source and the whole reporting day", () => {
  it.each([
    ["another namespace", { namespace: "MAIN-OFFICE" }],
    ["another source instance", { sourceInstanceId: "ESSL-001" }],
    ["a start after local midnight", { from: "2026-12-30T00:01:00+05:30" }],
    ["an end before the reporting instant", { through: "2026-12-30T09:59:00+05:30" }],
  ])("%s cannot establish a missing check-in", async (_name, change) => {
    expect(outcome(await run({ questionId: "WI-02" }), "TM-295")).toBe("MISSING_CHECK_IN");
    await annexeCoverage(change);
    expect(outcome(await run({ questionId: "WI-02" }), "TM-295")).toBe("UNASSESSED");
  });
});

describe("B05 WI-01 is qualified when coverage is incomplete", () => {
  const qualified = (r: WorkforceResult) =>
    r.qualifications.some((q) => q.startsWith("Attendance coverage is incomplete or missing"));
  /** Leaves only Lata's verified annexe punch, so identity evidence is not the cause. */
  const onlyLata = () =>
    driver.mutate(["attendancePunches"], (tx) => {
      const lata = tx.all("attendancePunches").find((p) => p.sourceRecordId === "01003")!;
      tx.clear("attendancePunches");
      tx.add("attendancePunches", lata);
    });
  it("complete coverage needs no qualification", async () => {
    await onlyLata();
    const r = await run();
    expect(r.status).toBe("COMPLETE");
    expect(qualified(r)).toBe(false);
  });
  it.each([
    ["short", { through: "2026-12-30T09:30:00+05:30" }],
    ["late-starting", { from: "2026-12-30T08:00:00+05:30" }],
    ["missing", null],
  ])("%s coverage keeps verified positive check-ins", async (_name, change) => {
    await onlyLata();
    await annexeCoverage(change);
    const r = await run();
    expect(r.rows.map((row) => row.member.memberId)).toEqual(["TM-298"]);
    expect(r.status).toBe("PARTIAL");
    expect(qualified(r)).toBe(true);
  });
  it.each([
    ["short", { through: "2026-12-30T09:30:00+05:30" }],
    ["missing", null],
  ])("%s coverage is qualified with no punches at all", async (_name, change) => {
    await driver.mutate(["attendancePunches"], (tx) => tx.clear("attendancePunches"));
    await annexeCoverage(change);
    const r = await run();
    expect(r.rows).toEqual([]);
    expect(r.status).toBe("PARTIAL");
    expect(qualified(r)).toBe(true);
  });
});

describe("B06 unresolved evidence stays with its own source", () => {
  it("a main-office conflict does not suppress a fully covered annexe result", async () => {
    await grantManager(externalKey("ESSL-001", "MAIN-OFFICE", "00874"));
    const r = await run({ questionId: "WI-02", persona: "WORKFORCE_MANAGER" });
    expect(outcome(r, "TM-274")).toBe("MISSING_CHECK_IN");
    expect(outcome(r, "TM-289")).toBe("UNASSESSED");
    expect(r.unresolved).toEqual([]);
    expect(JSON.stringify(r)).not.toContain("00874");
  });
  it("unresolved evidence on the same source still blocks the result", async () => {
    await grantManager(externalKey("ESSL-002", "BANQUET-ANNEXE", "01010"));
    expect(
      outcome(await run({ questionId: "WI-02", persona: "WORKFORCE_MANAGER" }), "TM-274"),
    ).toBe("MISSING_CHECK_IN");
    await punch("01010", "09:03");
    expect(
      outcome(await run({ questionId: "WI-02", persona: "WORKFORCE_MANAGER" }), "TM-274"),
    ).toBe("UNASSESSED");
  });
  it("a failed main-office identity check leaves the annexe result intact", async () => {
    const resolve = api.entityRegistry.resolve;
    const failing = async (instance: string) => {
      vi.spyOn(api.entityRegistry, "resolve").mockImplementation((i, o) =>
        i.sourceInstanceId === instance && i.sourceRecordIds[0]!.endsWith("3")
          ? resolve({ ...i, sourceInstanceId: "unknown" }, o)
          : resolve(i, o),
      );
      return outcome(await run({ questionId: "WI-02" }), "TM-295");
    };
    expect(await failing("ESSL-001")).toBe("MISSING_CHECK_IN");
    expect(await failing("ESSL-002")).toBe("UNASSESSED");
  });
});
