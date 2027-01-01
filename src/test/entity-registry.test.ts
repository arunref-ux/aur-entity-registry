import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { evaluateMatch, selectCandidates } from "@/domain/matching";
import { ApiError } from "@/contracts/api";
import type { Services } from "@/contracts/services";
import { createSimulatedServices } from "@/simulation";
import { COASTAL, createDemoDataset, SUNRISE } from "@/simulation/seed/dataset";
import { IndexedDbDriver } from "@/simulation/storage/indexeddb-driver";
import { LocalStorageDriver } from "@/simulation/storage/local-storage-driver";
import { initialiseStorage } from "@/simulation/storage/migrations";

let factory: IDBFactory;
let driver: IndexedDbDriver;
let api: Services;

const TEST_GROUP = { instanceId: "ESSL-001" };

async function open() {
  driver = await IndexedDbDriver.open("test", factory);
  api = await createSimulatedServices(driver);
}
async function as(userId: string, tenantId = SUNRISE) {
  await api.simulation.switchContext({ userId, tenantId });
}
async function configure(patch: Parameters<Services["simulation"]["updateSettings"]>[0]) {
  const { state } = await api.simulation.getSnapshot();
  await as("user-developer", state.tenantId);
  await api.simulation.updateSettings(patch);
  await as(state.userId, state.tenantId);
}
const sourceRecord = async (code: string, instanceId = "ESSL-001") => {
  const { data } = await api.entityMapping.listMappings({ search: code, instanceId });
  const found = data.items[0];
  if (!found) throw new Error(`No source record ${code}`);
  return found;
};
const entityByMaster = async (code: string) => {
  const { data } = await api.entityRegistry.listEntities({ search: code });
  const found = data.items.find((e) => e.masterReference === code);
  if (!found) throw new Error(`No entity for ${code}`);
  return found.entity;
};
const counts = async () => (await api.entityMapping.listMappings(TEST_GROUP)).data.counts;
const pendingOf = async (code: string, instanceId = "ESSL-001") => {
  const candidate = (await sourceRecord(code, instanceId)).pending[0];
  if (!candidate) throw new Error(`${code} has no candidate`);
  return candidate.mapping;
};
const confirm872 = async () => {
  const mapping = await pendingOf("00872");
  return (await api.entityMapping.confirm({ mappingId: mapping.id, expectedRevision: 1 })).data;
};
const resolve = async (code: string, asOf?: string, sourceInstanceId = "ESSL-001") => {
  const { data } = await api.entityRegistry.resolve({
    sourceInstanceId,
    sourceObjectType: "EMPLOYEE",
    sourceRecordIds: [code],
    asOf,
  });
  return data.results[0];
};
const failure = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(error instanceof ApiError)) throw new Error("Expected the request to be refused.");
  return error;
};

beforeEach(async () => {
  factory = new IDBFactory();
  await open();
  await configure({ latencyMs: 0 });
});
afterEach(() => driver.close());

describe("mapping workflow", () => {
  it("AC-02 starts with one record in each status and keeps leading zeros", async () => {
    expect(await counts()).toEqual({ ALL: 4, VERIFIED: 1, SUGGESTED: 1, CONFLICT: 1, UNMAPPED: 1 });
    expect((await sourceRecord("00872")).record.sourceRecordId).toBe("00872");
    expect((await resolve("872"))?.resolutionStatus).toBe("NOT_FOUND");
  });

  it("AC-03 to AC-07 confirms, resolves, audits and survives a reload", async () => {
    expect(await resolve("00872")).toMatchObject({
      resolutionStatus: "UNRESOLVED",
      mappingStatus: "SUGGESTED",
      entityId: null,
    });
    expect((await resolve("00873"))?.entityId).toBe("ENT-002");
    const { correlationId } = await api.entityMapping.confirm({
      mappingId: (await pendingOf("00872")).id,
      expectedRevision: 1,
    });
    driver.close();
    await open();
    expect(await counts()).toEqual({ ALL: 4, VERIFIED: 2, SUGGESTED: 0, CONFLICT: 1, UNMAPPED: 1 });
    expect(await resolve("00872")).toMatchObject({
      resolutionStatus: "RESOLVED",
      mappingStatus: "VERIFIED",
      entityId: "ENT-001",
    });
    const ramesh = await entityByMaster("TM-287");
    const links = await api.entityRegistry.getEntityMappings(ramesh.id);
    expect(links.data.verified.map((v) => v.source.record.sourceRecordId).sort()).toEqual([
      "00872",
      "TM-287",
    ]);
    const history = await api.audit.listHistory({
      eventType: "MAPPING_CONFIRMED",
      search: "00872",
    });
    expect(history.data.items).toHaveLength(1);
    expect(history.data.items[0]?.correlationId).toBe(correlationId);
  });

  it("AC-08 keeps rejection history and does not repeat the rejected suggestion", async () => {
    const mapping = await pendingOf("00872");
    const input = { mappingId: mapping.id, expectedRevision: 1 };
    expect((await failure(api.entityMapping.reject({ ...input, reason: " " }))).code).toBe(
      "VALIDATION_FAILED",
    );
    await api.entityMapping.reject({ ...input, reason: "Different person" });
    const refreshed = await api.entityMapping.refreshSuggestions();
    expect(refreshed.data.suppressed).toBeGreaterThan(0);
    const after = await sourceRecord("00872");
    expect(after.mappingStatus).toBe("UNMAPPED");
    expect(after.history[0]?.mapping).toMatchObject({
      mappingStatus: "REJECTED",
      changeReason: "Different person",
    });
    // New evidence lifts the suppression.
    await driver.mutate(["esslEmployees"], (tx) => {
      const row = tx
        .all("esslEmployees")
        .find((e) => e.employeeCode === "00872" && e.tenantId === SUNRISE);
      if (row) tx.put("esslEmployees", { ...row, hrReference: "TM-287" });
    });
    await api.entityMapping.refreshSuggestions();
    expect((await sourceRecord("00872")).mappingStatus).toBe("SUGGESTED");
  });

  it("AC-09 never verifies an ambiguous record automatically", async () => {
    await api.entityMapping.refreshSuggestions();
    const record = await sourceRecord("00874");
    expect(record.mappingStatus).toBe("CONFLICT");
    expect(record.pending.map((p) => p.entity.masterReference).sort()).toEqual([
      "TM-289",
      "TM-290",
    ]);
    const mapping = await pendingOf("00874");
    const input = { mappingId: mapping.id, expectedRevision: 1 };
    expect((await failure(api.entityMapping.confirm(input))).code).toBe("VALIDATION_FAILED");
    await api.entityMapping.confirm({ ...input, reason: "Checked against the shift register" });
    const after = await sourceRecord("00874");
    expect(after.mappingStatus).toBe("VERIFIED");
    expect(after.history.map((h) => h.mapping.mappingStatus)).toEqual(["REJECTED"]);
  });

  it("AC-10 lets a reviewer map manually, only to compatible types", async () => {
    await as("user-reviewer");
    const david = await sourceRecord("00875");
    const base = {
      sourceRecordId: david.record.id,
      concurrencyToken: david.concurrencyToken,
      reason: "Confirmed with HR",
    };
    const organisation = await entityByMaster("ORG-001");
    expect(
      (await failure(api.entityMapping.establishManual({ ...base, entityId: organisation.id })))
        .code,
    ).toBe("INCOMPATIBLE_TYPE");
    const arjun = await entityByMaster("TM-301");
    await api.entityMapping.establishManual({ ...base, entityId: arjun.id });
    expect((await sourceRecord("00875")).linked?.entity.masterReference).toBe("TM-301");
  });

  it("AC-15 prevents a second verified mapping and requires an explicit replacement", async () => {
    const priya = await sourceRecord("00873");
    const input = {
      sourceRecordId: priya.record.id,
      entityId: (await entityByMaster("TM-289")).id,
      reason: "Device reassigned",
      concurrencyToken: priya.concurrencyToken,
    };
    expect((await failure(api.entityMapping.establishManual(input))).code).toBe(
      "DUPLICATE_MAPPING",
    );
    await as("user-reviewer");
    expect(
      (await failure(api.entityMapping.establishManual({ ...input, replaceVerified: true }))).code,
    ).toBe("ACCESS_DENIED");
    await as("user-admin");
    await api.entityMapping.establishManual({ ...input, replaceVerified: true });
    expect((await resolve("00873"))?.entityId).toBe("ENT-003");
    expect((await resolve("00873", "2026-06-01T10:00:00+05:30"))?.entityId).toBe("ENT-002");
  });

  it("AC-16 rejects a stale revision", async () => {
    const stale = await pendingOf("00872");
    await confirm872();
    const error = await failure(
      api.entityMapping.reject({ mappingId: stale.id, expectedRevision: 1, reason: "Late" }),
    );
    expect(error).toMatchObject({ code: "STALE_REVISION", status: 409 });
  });

  it("AC-17 deactivates without losing historical resolution", async () => {
    const linked = (await sourceRecord("00873")).linked;
    if (!linked) throw new Error("00873 should be verified");
    const until = "2026-12-15T00:00:00+05:30";
    await api.entityMapping.deactivate({
      mappingId: linked.mapping.id,
      expectedRevision: 1,
      effectiveUntil: until,
      reason: "Device returned",
    });
    expect((await sourceRecord("00873")).mappingStatus).toBe("UNMAPPED");
    // Inclusive start, exclusive end.
    expect((await resolve("00873", "2026-12-14T23:59:59+05:30"))?.entityId).toBe("ENT-002");
    expect((await resolve("00873", until))?.entityId).toBeNull();
    expect((await resolve("00873", linked.mapping.effectiveFrom ?? ""))?.entityId).toBe("ENT-002");
    // The closed period stays protected from a backdated mapping.
    const record = await sourceRecord("00873");
    const manual = {
      sourceRecordId: record.record.id,
      entityId: (await entityByMaster("TM-289")).id,
      concurrencyToken: record.concurrencyToken,
      reason: "Backdated",
    };
    expect(
      (
        await failure(
          api.entityMapping.establishManual({
            ...manual,
            effectiveFrom: "2026-11-01T00:00:00+05:30",
          }),
        )
      ).code,
    ).toBe("DUPLICATE_MAPPING");
  });

  it("BR-18 leaves the mapping unchanged when its audit event cannot be written", async () => {
    const mapping = await pendingOf("00872");
    await expect(
      driver.mutate(["mappings", "mappingEvents"], (tx) => {
        tx.put("mappings", { ...mapping, mappingStatus: "VERIFIED" });
        const event = tx.all("mappingEvents")[0];
        if (event) tx.add("mappingEvents", event);
      }),
    ).rejects.toThrow("Duplicate key");
    expect((await sourceRecord("00872")).mappingStatus).toBe("SUGGESTED");
    await expect(
      driver.mutate(["mappingEvents"], (tx) => {
        const event = tx.all("mappingEvents")[0];
        if (event) tx.put("mappingEvents", { ...event, reason: "edited" });
      }),
    ).rejects.toThrow("append-only");
  });

  it("AC-18 keeps two members with a reused email separate", async () => {
    const [former, current] = [await entityByMaster("TM-294"), await entityByMaster("TM-295")];
    const members = (await api.teamManagement.listTeamMembers()).data;
    const email = (id: string) => members.find((m) => m.membershipId === id)?.email;
    expect(email("TM-294")).toBe(email("TM-295"));
    expect(former.id).not.toBe(current.id);
    const source = (await sourceRecord("TM-295", "TEAM-001")).record.id;
    const { data } = await api.entityMapping.compare(source, former.id);
    expect(["MULTIPLE_ATTRIBUTES", "STRONG_IDENTIFIER"]).not.toContain(data.evaluation.label);
  });

  it("AC-23 registers a provisional entity without touching other applications", async () => {
    const before = (await api.teamManagement.listTeamMembers()).data.length;
    const { data } = await api.entityRegistry.registerProvisional({
      entityTypeCode: "TEAM_MEMBER",
      displayName: "David",
      reason: "Agency worker",
      sourceRecordId: (await sourceRecord("00875")).record.id,
    });
    expect(data.entity).toMatchObject({ status: "PROVISIONAL", masterSourceReference: null });
    expect((await api.teamManagement.listTeamMembers()).data).toHaveLength(before);
  });
});

describe("dashboard", () => {
  it("AC-01 recalculates metrics from stored records", async () => {
    const before = (await api.entityRegistry.getDashboardSummary()).data;
    await confirm872();
    const after = (await api.entityRegistry.getDashboardSummary()).data;
    expect(after.verifiedActive).toBe(before.verifiedActive + 1);
    expect(after.eligibleActive).toBe(before.eligibleActive);
    expect(after.coveragePercent).toBe(
      Math.round((after.verifiedActive / after.eligibleActive) * 1000) / 10,
    );
  });
});

describe("access control", () => {
  it("AC-11 refuses every change by a viewer in the service", async () => {
    await as("user-viewer");
    const mapping = await pendingOf("00872");
    const record = await sourceRecord("00875");
    const revision = { mappingId: mapping.id, expectedRevision: 1 };
    const attempts = [
      api.entityMapping.confirm(revision),
      api.entityMapping.reject({ ...revision, reason: "x" }),
      api.entityMapping.deactivate({
        ...revision,
        reason: "x",
        effectiveUntil: "2026-12-30T10:00:00+05:30",
      }),
      api.entityMapping.establishManual({
        sourceRecordId: record.record.id,
        entityId: mapping.canonicalEntityId,
        reason: "x",
        concurrencyToken: record.concurrencyToken,
      }),
      api.entityRegistry.registerProvisional({
        entityTypeCode: "PERSON",
        displayName: "Xy",
        reason: "x",
      }),
      api.entityMapping.refreshSuggestions(),
    ];
    for (const attempt of attempts) expect((await failure(attempt)).code).toBe("ACCESS_DENIED");
  });

  it("AC-12 blocks an expired delegation and scopes a valid one", async () => {
    await as("user-cia-expired");
    expect((await failure(api.entityMapping.listMappings({}))).message).toContain("expired");
    expect((await failure(api.entityRegistry.getDashboardSummary())).code).toBe("ACCESS_DENIED");
    await as("user-cia");
    const { data } = await api.entityMapping.listMappings({ pageSize: 100 });
    expect(new Set(data.items.map((i) => i.instance.id))).toEqual(
      new Set(["ESSL-001", "TEAM-001"]),
    );
    const history = await api.audit.listHistory({ pageSize: 100 });
    expect(new Set(history.data.items.map((e) => e.sourceInstanceId))).toEqual(
      new Set(["ESSL-001", "TEAM-001"]),
    );
    expect((await api.entityRegistry.listEntities({ search: "ABC Industries" })).data.total).toBe(
      0,
    );
    expect((await failure(api.businessContacts.listContacts())).code).toBe("ACCESS_DENIED");
    await as("user-cia", COASTAL);
    expect((await failure(api.entityMapping.listMappings({}))).code).toBe("ACCESS_DENIED");
  });

  it("AC-19 fails closed when Access Control is unavailable", async () => {
    const mapping = await pendingOf("00872");
    await configure({ outages: { ESSL: false, TEAM_MANAGEMENT: false, ACCESS_CONTROL: true } });
    for (const attempt of [
      api.entityMapping.listMappings({}),
      api.entityMapping.confirm({ mappingId: mapping.id, expectedRevision: 1 }),
      api.accessControl.getEffectivePermissions(),
    ])
      expect((await failure(attempt)).code).toBe("ACCESS_CONTROL_UNAVAILABLE");
    await api.simulation.restoreServices();
    expect((await sourceRecord("00872")).mappingStatus).toBe("SUGGESTED");
  });

  it("AC-21 and AC-22 limits the reference to internal personas", async () => {
    for (const user of ["user-admin", "user-reviewer", "user-viewer", "user-cia"]) {
      await as(user);
      expect((await failure(api.implementationReference.getReference())).code).toBe(
        "ACCESS_DENIED",
      );
      expect((await failure(api.simulation.updateSettings({ latencyMs: 5 }))).code).toBe(
        "ACCESS_DENIED",
      );
    }
    await as("user-developer");
    const { data } = await api.implementationReference.getReference();
    expect(data.markdown).toContain("Entity Registry v1.0 — Phase 1");
    expect((await failure(api.entityRegistry.listEntities({}))).code).toBe("ACCESS_DENIED");
  });
});

describe("tenant isolation", () => {
  it("AC-13 and AC-14 separates identical codes and never crosses tenants", async () => {
    const sunrise = await sourceRecord("00872");
    const ramesh = await entityByMaster("TM-287");
    await as("user-admin", COASTAL);
    expect((await resolve("00872", undefined, "ESSL-101"))?.entityId).toBe("ENT-001");
    expect((await sourceRecord("00872", "ESSL-101")).record.sourceDisplayName).toBe(
      "Lakshmi Menon",
    );
    expect((await api.entityRegistry.listEntities({ search: "Ramesh" })).data.total).toBe(0);
    for (const error of await Promise.all(
      [
        api.entityRegistry.getEntity(ramesh.id),
        api.connectorRegistry.getSourceRecord(sunrise.record.id),
        resolve("00872"),
        api.entityMapping.getMapping(sunrise.pending[0]?.mapping.id ?? ""),
      ].map(failure),
    ))
      expect(error.code).toBe("NOT_FOUND");
    const own = await sourceRecord("00880", "ESSL-101");
    expect(
      (
        await failure(
          api.entityMapping.establishManual({
            sourceRecordId: own.record.id,
            entityId: ramesh.id,
            reason: "x",
            concurrencyToken: own.concurrencyToken,
          }),
        )
      ).code,
    ).toBe("NOT_FOUND");
  });

  it("AC-24 discards a read or write that started before the context changed", async () => {
    const mapping = await pendingOf("00872");
    await configure({ latencyMs: 40 });
    const read = failure(api.entityRegistry.listEntities({}));
    const write = failure(
      api.entityMapping.confirm({ mappingId: mapping.id, expectedRevision: 1 }),
    );
    await new Promise((r) => setTimeout(r, 10));
    await as("user-admin", COASTAL);
    expect((await read).code).toBe("CONTEXT_CHANGED");
    expect((await write).code).toBe("CONTEXT_CHANGED");
    await as("user-admin");
    expect((await sourceRecord("00872")).mappingStatus).toBe("SUGGESTED");
  });

  it("refuses a request context that the platform did not issue", async () => {
    const forged = {
      tenantId: COASTAL,
      userId: "user-admin",
      now: "2026-12-30T10:00:00+05:30",
      epoch: 1,
      correlationId: "x",
    };
    expect((await failure(api.entityRegistry.listEntities({}, { upstream: forged }))).code).toBe(
      "ACCESS_DENIED",
    );
  });
});

describe("source outages", () => {
  it("labels cached data and blocks confirmation without live evidence", async () => {
    const record = await sourceRecord("00872");
    const mapping = await pendingOf("00872");
    await configure({ outages: { ESSL: true, TEAM_MANAGEMENT: false, ACCESS_CONTROL: false } });
    const { data } = await api.connectorRegistry.getSourceRecord(record.record.id);
    expect(data.freshness).toMatchObject({ mode: "CACHED", asOf: record.record.lastSyncedAt });
    expect(
      (await failure(api.entityMapping.confirm({ mappingId: mapping.id, expectedRevision: 1 })))
        .code,
    ).toBe("SOURCE_UNAVAILABLE");
  });
});

describe("storage", () => {
  it("AC-20 restores the original dataset on reset", async () => {
    await confirm872();
    await as("user-developer");
    await api.simulation.resetDemoData();
    const stored = await driver.read(["mappings", "mappingEvents", "entities"], (tx) => ({
      mappings: tx.all("mappings"),
      events: tx.all("mappingEvents").length,
      entities: tx.all("entities").length,
    }));
    const original = createDemoDataset();
    const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
    expect([...stored.mappings].sort(byId)).toEqual([...original.mappings].sort(byId));
    expect(stored.events).toBe(original.mappingEvents.length);
    expect(stored.entities).toBe(original.entities.length);
  });

  it("migrates saved data in place and refuses a newer version without resetting", async () => {
    await confirm872();
    const step = {
      to: 4,
      description: "test step after the released Phase 2A migration",
      migrate: (tx: Parameters<Parameters<IndexedDbDriver["mutate"]>[1]>[0]) => {
        for (const t of tx.all("tenants")) tx.put("tenants", { ...t, name: `${t.name}.` });
      },
    };
    expect(await initialiseStorage(driver, createDemoDataset, [step])).toBe(4);
    expect((await sourceRecord("00872")).mappingStatus).toBe("VERIFIED");
    await expect(initialiseStorage(driver, createDemoDataset, [])).rejects.toThrow("schema v4");
    expect((await sourceRecord("00872")).mappingStatus).toBe("VERIFIED");
  });

  it("persists through the localStorage fallback", async () => {
    localStorage.clear();
    const first = await createSimulatedServices(new LocalStorageDriver("fallback", localStorage));
    await first.simulation.switchContext({ tenantId: COASTAL });
    const second = await createSimulatedServices(new LocalStorageDriver("fallback", localStorage));
    expect((await second.simulation.getSnapshot()).state.tenantId).toBe(COASTAL);
  });
});

describe("Phase 1.1 regressions", () => {
  const ownerChange = async (
    code: string,
    patch: { hrReference?: string; deviceName?: string },
  ) => {
    await driver.mutate(["esslEmployees"], (tx) => {
      const row = tx
        .all("esslEmployees")
        .find(
          (e) =>
            e.employeeCode === code && e.sourceInstanceId === "ESSL-001" && e.tenantId === SUNRISE,
        );
      if (!row) throw new Error("Missing eSSL fixture");
      tx.put("esslEmployees", { ...row, ...patch });
    });
  };
  const storedDecisions = () =>
    driver.read(["mappings", "mappingEvents", "entities"], (tx) => ({
      mappings: tx.all("mappings"),
      events: tx.all("mappingEvents"),
      entities: tx.all("entities"),
    }));

  it("RT-01 refuses changed HR evidence and writes neither verification nor confirmation event", async () => {
    const source = await sourceRecord("00872");
    const mapping = await pendingOf("00872");
    const reviewed = (await api.entityMapping.compare(source.record.id, mapping.canonicalEntityId))
      .data;
    await ownerChange("00872", { hrReference: "TM-289" });
    const before = await storedDecisions();
    const error = await failure(
      api.entityMapping.confirm({
        mappingId: mapping.id,
        expectedRevision: mapping.revision,
        reviewedFingerprint: reviewed.evaluation.fingerprint,
      }),
    );
    expect(error).toMatchObject({ code: "STALE_REVISION", status: 409 });
    expect(await storedDecisions()).toEqual(before);
    expect((await sourceRecord("00872")).mappingStatus).toBe("SUGGESTED");
    expect(
      (await api.audit.listHistory({ eventType: "MAPPING_CONFIRMED", search: "00872" })).data.total,
    ).toBe(0);
    expect(
      (
        await failure(
          api.entityMapping.confirm({ mappingId: mapping.id, expectedRevision: mapping.revision }),
        )
      ).code,
    ).toBe("STALE_REVISION");
  });

  it("RT-02 a fresh authorised conflicting decision requires justification and records actual evidence", async () => {
    const source = await sourceRecord("00872");
    const mapping = await pendingOf("00872");
    await ownerChange("00872", { hrReference: "TM-289", deviceName: "Changed owner name" });
    const comparison = (
      await api.entityMapping.compare(source.record.id, mapping.canonicalEntityId)
    ).data;
    expect(comparison.evaluation.label).toBe("CONFLICTING");
    expect(comparison.evaluation.fields[0]?.source).toBe("Changed owner name");
    const input = {
      mappingId: mapping.id,
      expectedRevision: 1,
      reviewedFingerprint: comparison.evaluation.fingerprint,
    };
    const before = await storedDecisions();
    expect((await failure(api.entityMapping.confirm({ ...input, reason: " " }))).code).toBe(
      "VALIDATION_FAILED",
    );
    expect(await storedDecisions()).toEqual(before);
    await as("user-reviewer");
    const result = (
      await api.entityMapping.confirm({
        ...input,
        reason: "Verified with HR that this device belongs to TM-287",
      })
    ).data;
    expect(result.matchingEvidence.fingerprint).toBe(comparison.evaluation.fingerprint);
    expect(result.changeReason).toContain("Verified with HR");
    const event = (await api.audit.listHistory({ eventType: "MAPPING_CONFIRMED", search: "00872" }))
      .data.items[0];
    expect(event?.newValue?.evidence).toEqual(result.matchingEvidence);
  });

  it("RT-02 unsupported current evidence needs a nonblank justification", async () => {
    const source = await sourceRecord("00872");
    const mapping = await pendingOf("00872");
    await driver.mutate(["esslEmployees"], (tx) => {
      const owner = tx
        .all("esslEmployees")
        .find(
          (e) =>
            e.employeeCode === "00872" &&
            e.sourceInstanceId === "ESSL-001" &&
            e.tenantId === SUNRISE,
        );
      if (!owner) throw new Error("Missing owner fixture");
      tx.put("esslEmployees", {
        ...owner,
        deviceName: "Unrelated Identity",
        hrReference: null,
        mobile: null,
        department: null,
      });
    });
    const comparison = (
      await api.entityMapping.compare(source.record.id, mapping.canonicalEntityId)
    ).data;
    expect(comparison.evaluation.label).toBe("NONE");
    const input = {
      mappingId: mapping.id,
      expectedRevision: mapping.revision,
      reviewedFingerprint: comparison.evaluation.fingerprint,
    };
    const before = await storedDecisions();
    expect((await failure(api.entityMapping.confirm({ ...input, reason: " " }))).code).toBe(
      "VALIDATION_FAILED",
    );
    expect(await storedDecisions()).toEqual(before);
    const verified = (
      await api.entityMapping.confirm({
        ...input,
        reason: "Checked physical identity documents with the owner",
      })
    ).data;
    expect(verified.matchingEvidence.label).toBe("NONE");
    expect(verified.changeReason).toContain("physical identity documents");
  });

  it("RT-02 manual decisions also refuse stale reviewed evidence without changing data", async () => {
    const source = await sourceRecord("00875");
    const target = await entityByMaster("TM-301");
    const comparison = (await api.entityMapping.compare(source.record.id, target.id)).data;
    await ownerChange("00875", { deviceName: "Changed source identity" });
    const before = await storedDecisions();
    expect(
      (
        await failure(
          api.entityMapping.establishManual({
            sourceRecordId: source.record.id,
            entityId: target.id,
            reason: "Checked identity",
            concurrencyToken: source.concurrencyToken,
            reviewedFingerprint: comparison.evaluation.fingerprint,
          }),
        )
      ).code,
    ).toBe("STALE_REVISION");
    expect(await storedDecisions()).toEqual(before);
  });

  it("RT-03 a unique uncontradicted HR match wins over an unrelated reused mobile", () => {
    const source = { name: "Anita Rao", attributes: { hrReference: "TM-1", mobile: "9876543210" } };
    const authoritative = {
      id: "A",
      evaluation: evaluateMatch(source, { name: "Anita Rao", attributes: { hrReference: "TM-1" } }),
    };
    const mobileOnly = {
      id: "B",
      evaluation: evaluateMatch(source, {
        name: "Someone Else",
        attributes: { hrReference: "TM-2", mobile: "9876543210" },
      }),
    };
    expect(selectCandidates([authoritative, mobileOnly])).toEqual({
      status: "SUGGESTED",
      candidates: [authoritative],
    });
  });

  it("RT-04 split GSTIN/contact-code evidence retains both contradicted authoritative candidates", () => {
    const source = { name: "Company", attributes: { gstin: "G1", contactCode: "C1" } };
    const all = [
      {
        id: "A",
        evaluation: evaluateMatch(source, {
          name: "A",
          attributes: { gstin: "G1", contactCode: "C2" },
        }),
      },
      {
        id: "B",
        evaluation: evaluateMatch(source, {
          name: "B",
          attributes: { gstin: "G2", contactCode: "C1" },
        }),
      },
      {
        id: "unrelated",
        evaluation: evaluateMatch(source, {
          name: "Other",
          attributes: { gstin: "G3", contactCode: "C3" },
        }),
      },
    ];
    expect(selectCandidates(all)).toEqual({ status: "CONFLICT", candidates: all.slice(0, 2) });
  });

  it("RT-05 provider lookups validate immutable key, tenant, instance, namespace and object type", async () => {
    const record = (await sourceRecord("00872")).record;
    const otherInstance = (await api.connectorRegistry.listSourceInstances()).data.find(
      (i) => i.id === "ESSL-002",
    );
    if (!otherInstance) throw new Error("Missing second eSSL instance");
    const sameCodeOtherInstance = {
      ...record,
      id: "duplicate-other-instance",
      sourceInstanceId: otherInstance.id,
      namespace: otherInstance.companyOrNamespace,
    };
    await driver.mutate(["sourceRecords", "esslEmployees"], (tx) => {
      tx.add("sourceRecords", sameCodeOtherInstance);
      const employee = tx
        .all("esslEmployees")
        .find(
          (e) =>
            e.employeeCode === "00872" &&
            e.sourceInstanceId === "ESSL-001" &&
            e.tenantId === SUNRISE,
        );
      if (!employee) throw new Error("Missing owner fixture");
      tx.add("esslEmployees", {
        ...employee,
        id: "duplicate-owner",
        sourceInstanceId: "ESSL-002",
        deviceName: "Different instance owner",
      });
    });
    const options = {};
    expect((await api.essl.readLive(record, options)).data.nativeId).toBe("00872");
    expect((await api.essl.readLive(sameCodeOtherInstance, options)).data.name).not.toBe(
      (await api.essl.readLive(record, options)).data.name,
    );
    for (const patch of [
      { tenantId: COASTAL },
      { sourceInstanceId: "ESSL-002" },
      { namespace: "OTHER" },
      { sourceObjectType: "OTHER" },
      { sourceRecordId: "872" },
    ]) {
      expect((await failure(api.essl.readLive({ ...record, ...patch }, options))).code).toBe(
        "VALIDATION_FAILED",
      );
      expect((await failure(api.essl.readLiveMany([{ ...record, ...patch }], options))).code).toBe(
        "VALIDATION_FAILED",
      );
    }
    await driver.mutate(["sourceRecords"], (tx) => {
      tx.add("sourceRecords", { ...record, id: "other-namespace", namespace: "OTHER" });
      tx.add("sourceRecords", { ...record, id: "other-object", sourceObjectType: "OTHER" });
    });
    expect(
      (
        await failure(
          api.essl.readLive({ ...record, id: "other-namespace", namespace: "OTHER" }, options),
        )
      ).code,
    ).toBe("VALIDATION_FAILED");
    expect(
      (
        await failure(
          api.essl.readLiveMany(
            [{ ...record, id: "other-object", sourceObjectType: "OTHER" }],
            options,
          ),
        )
      ).code,
    ).toBe("VALIDATION_FAILED");
    expect(
      (
        await failure(
          api.entityRegistry.resolve({
            sourceInstanceId: "ESSL-001",
            sourceObjectType: "EMPLOYEE",
            sourceRecordIds: ["00872"],
          }),
        )
      ).message,
    ).toContain("several namespaces");
    const scoped = (
      await api.entityRegistry.resolve({
        sourceInstanceId: "ESSL-001",
        sourceObjectType: "EMPLOYEE",
        namespace: record.namespace,
        sourceRecordIds: ["00872"],
      })
    ).data;
    expect(scoped.results[0]?.mappingStatus).toBe("SUGGESTED");
  });

  it("RT-06 missing live owner records never borrow evidence from another source", async () => {
    const source = await sourceRecord("00872");
    await driver.mutate(["esslEmployees"], (tx) => {
      const original = tx
        .all("esslEmployees")
        .find(
          (e) =>
            e.sourceInstanceId === "ESSL-001" &&
            e.employeeCode === "00872" &&
            e.tenantId === SUNRISE,
        );
      if (!original) throw new Error("Missing owner fixture");
      const rows = [
        ...tx.all("esslEmployees").filter((e) => e.id !== original.id),
        {
          ...original,
          id: "same-code-other-instance",
          sourceInstanceId: "ESSL-002",
          deviceName: "Unrelated owner",
        },
      ];
      tx.clear("esslEmployees");
      for (const row of rows) tx.add("esslEmployees", row);
    });
    const before = await storedDecisions();
    expect((await failure(api.connectorRegistry.getSourceRecord(source.record.id))).code).toBe(
      "NOT_FOUND",
    );
    const mapping = source.pending[0]?.mapping;
    if (!mapping) throw new Error("Missing suggestion");
    expect(
      (await failure(api.entityMapping.confirm({ mappingId: mapping.id, expectedRevision: 1 })))
        .code,
    ).toBe("NOT_FOUND");
    expect((await api.essl.readLiveMany([source.record], {})).data.size).toBe(0);
    expect(await storedDecisions()).toEqual(before);
  });

  it("RT-07 batch resolution preserves original leading-zero and distinct outcomes", async () => {
    const result = (
      await api.entityRegistry.resolve({
        sourceInstanceId: "ESSL-001",
        sourceObjectType: "EMPLOYEE",
        sourceRecordIds: ["00872", "00873", "00874", "00875", "872"],
      })
    ).data.results;
    expect(
      result.map((r) => [r.sourceRecordId, r.mappingStatus, r.resolutionStatus, r.entityId]),
    ).toEqual([
      ["00872", "SUGGESTED", "UNRESOLVED", null],
      ["00873", "VERIFIED", "RESOLVED", "ENT-002"],
      ["00874", "CONFLICT", "UNRESOLVED", null],
      ["00875", "UNMAPPED", "UNRESOLVED", null],
      ["872", null, "NOT_FOUND", null],
    ]);
  });

  it("RT-08 refuses reassignment of the actual TM-287 master even when comparing with TM-289", async () => {
    const source = await sourceRecord("TM-287", "TEAM-001");
    const target = await entityByMaster("TM-289");
    const before = await storedDecisions();
    const error = await failure(
      api.entityMapping.establishManual({
        sourceRecordId: source.record.id,
        entityId: target.id,
        reason: "Attempt reassignment",
        concurrencyToken: source.concurrencyToken,
        replaceVerified: true,
      }),
    );
    expect(error).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(error.message).toContain("Native Master Reference");
    expect(await storedDecisions()).toEqual(before);
    expect((await sourceRecord("TM-287", "TEAM-001")).linked?.entity.masterReference).toBe(
      "TM-287",
    );
  });

  it("RT-09 refuses deactivation and does not generate master replacement suggestions", async () => {
    const source = await sourceRecord("TM-287", "TEAM-001");
    const mapping = source.linked?.mapping;
    if (!mapping) throw new Error("Missing master mapping");
    const before = await storedDecisions();
    expect(
      (
        await failure(
          api.entityMapping.deactivate({
            mappingId: mapping.id,
            expectedRevision: mapping.revision,
            reason: "Try ending master",
            effectiveUntil: "2026-12-30T10:00:00+05:30",
          }),
        )
      ).code,
    ).toBe("VALIDATION_FAILED");
    expect(await storedDecisions()).toEqual(before);
    await api.entityMapping.refreshSuggestions();
    expect((await sourceRecord("TM-287", "TEAM-001")).pending).toHaveLength(0);
    // Association detection does not depend on the verified mapping or selected target.
    await driver.mutate(["mappings"], (tx) =>
      tx.put("mappings", {
        ...mapping,
        mappingStatus: "SUGGESTED",
        verifiedAt: null,
        effectiveFrom: null,
      }),
    );
    const pendingBefore = await storedDecisions();
    expect(
      (
        await failure(
          api.entityMapping.reject({
            mappingId: mapping.id,
            expectedRevision: mapping.revision,
            reason: "Try reject owner",
          }),
        )
      ).code,
    ).toBe("VALIDATION_FAILED");
    expect(
      (
        await failure(
          api.entityMapping.confirm({ mappingId: mapping.id, expectedRevision: mapping.revision }),
        )
      ).code,
    ).toBe("VALIDATION_FAILED");
    expect(await storedDecisions()).toEqual(pendingBefore);
  });

  it("RT-10 external correction and effective-dated historical resolution remain intact", async () => {
    const source = await sourceRecord("00873");
    const target = await entityByMaster("TM-289");
    const comparison = (await api.entityMapping.compare(source.record.id, target.id)).data;
    await api.entityMapping.establishManual({
      sourceRecordId: source.record.id,
      entityId: target.id,
      reason: "Authorised device reassignment",
      concurrencyToken: source.concurrencyToken,
      replaceVerified: true,
      reviewedFingerprint: comparison.evaluation.fingerprint,
    });
    expect((await resolve("00873"))?.entityId).toBe("ENT-003");
    expect((await resolve("00873", "2026-06-01T10:00:00+05:30"))?.entityId).toBe("ENT-002");
  });

  it("RT-11 external coverage excludes native, inactive, incompatible and expired records and respects scope", async () => {
    const views = (await api.entityMapping.listMappings({ pageSize: 100 })).data.items;
    const eligible = views.filter(
      (v) =>
        v.instance.sourceType === "EXTERNAL_CONNECTOR" &&
        v.record.sourceStatus === "ACTIVE" &&
        v.compatibleTypes.length > 0,
    );
    const summary = (await api.entityRegistry.getDashboardSummary()).data;
    expect(summary.eligibleActive).toBe(eligible.length);
    expect(summary.verifiedActive).toBe(
      eligible.filter((v) => v.mappingStatus === "VERIFIED").length,
    );
    const verified = await sourceRecord("00873");
    await driver.mutate(["sourceRecords", "mappings"], (tx) => {
      tx.add("sourceRecords", {
        ...verified.record,
        id: "inactive-external",
        sourceRecordId: "INACTIVE",
        sourceStatus: "INACTIVE",
      });
      tx.add("sourceRecords", {
        ...verified.record,
        id: "incompatible-external",
        sourceRecordId: "INCOMPATIBLE",
        sourceObjectType: "UNKNOWN",
      });
      const mapping = verified.linked?.mapping;
      if (!mapping) throw new Error("Missing verified fixture");
      tx.put("mappings", { ...mapping, effectiveUntil: "2026-12-01T00:00:00+05:30" });
    });
    const after = (await api.entityRegistry.getDashboardSummary()).data;
    expect(after.eligibleActive).toBe(summary.eligibleActive);
    expect(after.verifiedActive).toBe(summary.verifiedActive - 1);
    await as("user-cia");
    const scoped = (await api.entityRegistry.getDashboardSummary()).data;
    expect(scoped.eligibleActive).toBe(4);
    expect(scoped.instances.map((i) => i.instance.id).sort()).toEqual(["ESSL-001", "TEAM-001"]);
    await as("user-admin");
    await driver.mutate(["sourceRecords"], (tx) => {
      const natives = tx.all("sourceRecords").filter((r) => r.sourceInstanceId === "TEAM-001");
      tx.clear("sourceRecords");
      for (const native of natives) tx.add("sourceRecords", native);
    });
    expect((await api.entityRegistry.getDashboardSummary()).data).toMatchObject({
      eligibleActive: 0,
      verifiedActive: 0,
      coveragePercent: null,
    });
  });

  it("RT-12 pending review destination includes both suggested and conflicting records and updates", async () => {
    const before = (
      await api.entityMapping.listMappings({ mappingStatus: "PENDING", pageSize: 100 })
    ).data;
    expect(new Set(before.items.map((s) => s.mappingStatus))).toEqual(
      new Set(["SUGGESTED", "CONFLICT"]),
    );
    expect(before.total).toBe(before.counts.SUGGESTED + before.counts.CONFLICT);
    await confirm872();
    const after = (
      await api.entityMapping.listMappings({ mappingStatus: "PENDING", pageSize: 100 })
    ).data;
    expect(after.total).toBe(before.total - 1);
    expect(after.total).toBe(after.counts.SUGGESTED + after.counts.CONFLICT);
    for (const source of after.items) {
      for (const candidate of source.pending) {
        const latest = (await api.entityMapping.getMapping(candidate.mapping.id)).data;
        await api.entityMapping.reject({
          mappingId: latest.id,
          expectedRevision: latest.revision,
          reason: "Reviewed and rejected pending identity",
        });
      }
    }
    const empty = (await api.entityMapping.listMappings({ mappingStatus: "PENDING" })).data;
    expect(empty.total).toBe(0);
    expect(empty.counts.SUGGESTED + empty.counts.CONFLICT).toBe(0);
  });

  it("RT-13 entity-context linking uses permitted compatible sources and requires an explicit decision", async () => {
    const target = await entityByMaster("TM-287");
    const source = await sourceRecord("00875");
    const sources = (
      await api.entityMapping.listMappings({ entityType: "TEAM_MEMBER", pageSize: 100 })
    ).data.items;
    expect(sources.every((s) => s.compatibleTypes.includes("TEAM_MEMBER"))).toBe(true);
    const before = await storedDecisions();
    expect(
      (await api.entityMapping.compare(source.record.id, target.id)).data.target.entity.id,
    ).toBe(target.id);
    expect(await storedDecisions()).toEqual(before);
    const links = (await api.entityRegistry.getEntityMappings(target.id)).data;
    expect(links.suggested.some((s) => s.source.record.sourceRecordId === "00872")).toBe(true);
  });

  it("RT-14 direct provisional registration preserves all native owners and requires an unmapped origin", async () => {
    const source = await sourceRecord("00875");
    const ownerBefore = await driver.read(["teamMembers", "businessContacts", "users"], (tx) => [
      tx.all("teamMembers"),
      tx.all("businessContacts"),
      tx.all("users"),
    ]);
    const provisional = (
      await api.entityRegistry.registerProvisional({
        sourceRecordId: source.record.id,
        entityTypeCode: "TEAM_MEMBER",
        displayName: "David",
        reason: "Agency worker identity",
      })
    ).data;
    expect(provisional.entity).toMatchObject({
      status: "PROVISIONAL",
      verificationStatus: "UNVERIFIED",
      masterSourceReference: null,
      originatingSource: "ESSL-001",
    });
    expect(
      await driver.read(["teamMembers", "businessContacts", "users"], (tx) => [
        tx.all("teamMembers"),
        tx.all("businessContacts"),
        tx.all("users"),
      ]),
    ).toEqual(ownerBefore);
    expect((await sourceRecord("00875")).mappingStatus).toBe("UNMAPPED");
    expect(
      (
        await api.audit.listHistory({
          eventType: "ENTITY_REGISTERED",
          entityId: provisional.entity.id,
        })
      ).data.items[0],
    ).toMatchObject({ reason: "Agency worker identity", sourceRecordKey: source.record.id });
    const before = await storedDecisions();
    expect(
      (
        await failure(
          api.entityRegistry.registerProvisional({
            entityTypeCode: "TEAM_MEMBER",
            displayName: "Standalone",
            reason: "No source",
          }),
        )
      ).code,
    ).toBe("VALIDATION_FAILED");
    expect(
      (
        await failure(
          api.entityRegistry.registerProvisional({
            sourceRecordId: source.record.id,
            entityTypeCode: "TEAM_MEMBER",
            displayName: "David",
            reason: "Duplicate",
          }),
        )
      ).code,
    ).toBe("DUPLICATE_MAPPING");
    expect(await storedDecisions()).toEqual(before);
  });

  it("RT-15 viewers and expired delegated users cannot use new decision paths", async () => {
    const source = await sourceRecord("00875");
    const target = await entityByMaster("TM-287");
    const before = await storedDecisions();
    for (const user of ["user-viewer", "user-cia-expired"]) {
      await as(user);
      expect(
        (
          await failure(
            api.entityMapping.searchTargets({ sourceRecordId: source.record.id, search: "" }),
          )
        ).code,
      ).toBe("ACCESS_DENIED");
      expect(
        (
          await failure(
            api.entityMapping.establishManual({
              sourceRecordId: source.record.id,
              entityId: target.id,
              reason: "Try link",
              concurrencyToken: source.concurrencyToken,
            }),
          )
        ).code,
      ).toBe("ACCESS_DENIED");
      expect(
        (
          await failure(
            api.entityRegistry.registerProvisional({
              sourceRecordId: source.record.id,
              entityTypeCode: "TEAM_MEMBER",
              displayName: "David",
              reason: "Try register",
            }),
          )
        ).code,
      ).toBe("ACCESS_DENIED");
    }
    expect(await storedDecisions()).toEqual(before);
  });

  it("RT-16 reload persistence and protected Phase 1.1 Markdown remain functional", async () => {
    await confirm872();
    driver.close();
    await open();
    expect((await resolve("00872"))?.entityId).toBe("ENT-001");
    await as("user-developer");
    const markdown = (await api.implementationReference.getReference()).data.markdown;
    expect(markdown).toContain("Phase 1.1");
    expect(markdown).toContain("TM-287");
    await as("user-viewer");
    expect((await failure(api.implementationReference.getReference())).code).toBe("ACCESS_DENIED");
  });
});
