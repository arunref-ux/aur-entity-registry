import type { BusinessPersona, Deal, Invoice, TallyLedger } from "@/domain/financial";
import type {
  BusinessContact,
  CanonicalEntity,
  EntityMapping,
  SourceRecord,
} from "@/domain/models";
import { evaluateMatch, toEvidence } from "@/domain/matching";
import { contactAttributes } from "../adapters/native-applications";
import type { WriteTx } from "../storage/transaction";
const AT = "2026-04-06T11:30:00+05:30";
const SYNC = "2026-12-30T09:30:00+05:30";
export const DEMO_TENANTS = ["tenant-sunrise", "tenant-coastal"];
export const businessUserId = (persona: BusinessPersona) =>
  `demo-${persona.toLowerCase().replaceAll("_", "-")}`;
/** One-time additive extension. Existing records and user mapping decisions are never overwritten. */
export function appendFinancialDemo(tx: WriteTx): void {
  const type = tx.all("entityTypes").find((t) => t.code === "ORGANISATION");
  if (!type) throw new Error("The Organisation type is required.");
  if (!type.supportedSourceTypes.includes("CUSTOMER_LEDGER"))
    tx.put("entityTypes", {
      ...type,
      supportedSourceTypes: [...type.supportedSourceTypes, "CUSTOMER_LEDGER"],
    });
  for (const persona of ["BUSINESS_OWNER", "ACCOUNTANT", "SALES_MANAGER"] as const) {
    const id = businessUserId(persona);
    if (!tx.get("users", id))
      tx.add("users", {
        id,
        name:
          persona === "BUSINESS_OWNER"
            ? "Business Owner"
            : persona === "ACCOUNTANT"
              ? "Accountant"
              : "Sales Manager",
        role: persona,
        roleLabel: "Synthetic business execution",
        tenantIds: DEMO_TENANTS,
        delegation: null,
      });
  }
  const event = (
    record: SourceRecord,
    entity: CanonicalEntity,
    mapping: EntityMapping,
    native: boolean,
  ) => {
    const sequence =
      tx
        .all("mappingEvents")
        .filter((e) => e.tenantId === record.tenantId)
        .reduce((s, e) => Math.max(s, e.sequence), 0) + 1;
    tx.add("mappingEvents", {
      eventId: `evt-2a-${mapping.id}`,
      sequence,
      tenantId: record.tenantId,
      mappingId: mapping.id,
      eventType: native
        ? "ENTITY_REGISTERED"
        : mapping.mappingStatus === "VERIFIED"
          ? "MAPPING_CONFIRMED"
          : "MAPPING_SUGGESTED",
      previousValue: null,
      newValue: {
        mappingId: mapping.id,
        status: mapping.mappingStatus,
        entityDisplayId: entity.displayId,
        entityName: entity.displayName,
        effectiveFrom: mapping.effectiveFrom,
        effectiveUntil: null,
        revision: 1,
        evidence: mapping.matchingEvidence,
      },
      performedBy: "Phase 2A synthetic demonstration",
      performedAt: mapping.updatedAt,
      reason: mapping.matchingEvidence.explanation,
      correlationId: "cor-phase2a-seed",
      sourceInstanceId: record.sourceInstanceId,
      sourceApplication: native ? "Aurumi Business Contacts" : "Tally",
      sourceRecordKey: record.id,
      sourceRecordId: record.sourceRecordId,
      sourceDisplayName: record.sourceDisplayName,
      entityId: entity.id,
      entityDisplayId: entity.displayId,
      entityName: entity.displayName,
    });
  };
  const mappingFor = (
    record: SourceRecord,
    entity: CanonicalEntity,
    target: SourceRecord,
    verified: boolean,
    native: boolean,
  ) => {
    const mapping: EntityMapping = {
      id: `map-2a-${record.id}`,
      tenantId: record.tenantId,
      canonicalEntityId: entity.id,
      sourceRecordId: record.id,
      mappingStatus: verified ? "VERIFIED" : "SUGGESTED",
      matchingMethod: native ? "EXISTING_VERIFIED_REFERENCE" : "EXACT_AUTHORITATIVE_IDENTIFIER",
      matchingEvidence: toEvidence(
        evaluateMatch(
          { name: record.sourceDisplayName, attributes: record.sourceAttributes },
          { name: target.sourceDisplayName, attributes: target.sourceAttributes },
        ),
      ),
      verifiedBy: verified ? "Phase 2A synthetic demonstration" : null,
      verifiedAt: verified ? AT : null,
      effectiveFrom: verified ? AT : null,
      effectiveUntil: null,
      createdAt: verified ? AT : "2026-12-28T16:20:00+05:30",
      updatedAt: verified ? AT : "2026-12-28T16:20:00+05:30",
      changeReason: null,
      revision: 1,
    };
    tx.add("mappings", mapping);
    event(record, entity, mapping, native);
  };
  for (const tenantId of DEMO_TENANTS) {
    const prefix = tenantId === "tenant-sunrise" ? "sun" : "cst";
    const instanceId = tenantId === "tenant-sunrise" ? "TALLY-001" : "TALLY-101";
    const companyId = tenantId === "tenant-sunrise" ? "SUNRISE-BOOK" : "COASTAL-BOOK";
    const native = tx
      .all("sourceInstances")
      .find((i) => i.tenantId === tenantId && i.provider === "BUSINESS_CONTACTS");
    if (!native) throw new Error("Business Contacts is required for the synthetic scenario.");
    if (!tx.get("sourceInstances", instanceId))
      tx.add("sourceInstances", {
        id: instanceId,
        tenantId,
        provider: "TALLY",
        applicationName: "Tally",
        connectorName: "Tally Accounting",
        sourceType: "EXTERNAL_CONNECTOR",
        instanceName:
          tenantId === "tenant-sunrise" ? "Tally · Sunrise Hospitality" : "Tally · Coastal Hotels",
        companyOrNamespace: companyId,
        connectionStatus: "CONNECTED",
        lastSuccessfulSync: SYNC,
        configurationVersion: 1,
      });
    const nativeRecord = (c: BusinessContact): SourceRecord => ({
      id: `src-2a-${c.id}`,
      tenantId,
      sourceInstanceId: native.id,
      namespace: native.companyOrNamespace,
      sourceObjectType: c.kind === "ORGANISATION" ? "BUSINESS_ORGANISATION" : "CONTACT_PERSON",
      sourceRecordId: c.contactCode,
      sourceDisplayName: c.name,
      sourceAttributes: contactAttributes(c, null),
      sourceStatus: "ACTIVE",
      lastSyncedAt: SYNC,
      version: 1,
    });
    const register = (c: BusinessContact) => {
      let record = tx
        .all("sourceRecords")
        .find(
          (r) =>
            r.tenantId === tenantId &&
            r.sourceInstanceId === native.id &&
            r.sourceRecordId === c.contactCode &&
            r.sourceObjectType ===
              (c.kind === "ORGANISATION" ? "BUSINESS_ORGANISATION" : "CONTACT_PERSON"),
        );
      if (!record) {
        record = nativeRecord(c);
        tx.add("sourceRecords", record);
      }
      let entity = tx
        .all("entities")
        .find(
          (e) =>
            e.tenantId === tenantId &&
            e.masterSourceReference?.sourceInstanceId === native.id &&
            e.masterSourceReference.sourceRecordId === c.contactCode,
        );
      if (!entity) {
        const n =
          tx
            .all("entities")
            .filter((e) => e.tenantId === tenantId)
            .reduce((s, e) => Math.max(s, Number(e.displayId.slice(4)) || 0), 0) + 1;
        entity = {
          id: `ent-2a-${c.id}`,
          displayId: `ENT-${String(n).padStart(3, "0")}`,
          tenantId,
          entityTypeId: c.kind === "ORGANISATION" ? type.id : "type-person",
          displayName: c.name,
          originatingSource: native.id,
          masterSourceReference: {
            sourceInstanceId: native.id,
            sourceObjectType: record.sourceObjectType,
            sourceRecordId: c.contactCode,
          },
          status: "ACTIVE",
          verificationStatus: "VERIFIED",
          createdAt: AT,
          updatedAt: AT,
          createdBy: "Phase 2A synthetic demonstration",
          version: 1,
        };
        tx.add("entities", entity);
        mappingFor(record, entity, record, true, true);
      }
      return { record, entity };
    };
    const organisations = [
      "ABC Industries Pvt Ltd",
      "Sunrise Enterprises",
      "Delta Engineering",
    ].map((name, index) => {
      let organisation = tx
        .all("businessContacts")
        .find((c) => c.tenantId === tenantId && c.kind === "ORGANISATION" && c.name === name);
      if (!organisation) {
        organisation = {
          id: `2a-${prefix}-org-${index}`,
          tenantId,
          contactCode: `ORG-FI-${index + 1}`,
          kind: "ORGANISATION",
          name,
          city: "Pune",
          email: `accounts${index}@financial-${prefix}.example`,
          mobile: `+91 90000 7000${index}`,
          gstin: `SYN${prefix.toUpperCase()}FIGST${index}`,
          organisationCode: null,
          roleTitle: null,
          status: "ACTIVE",
        };
        tx.add("businessContacts", organisation);
      }
      const registered = register(organisation);
      return { organisation, ...registered };
    });
    for (const [index, org] of organisations.entries()) {
      const roles =
        index === 0
          ? ["Finance Manager", "Managing Director"]
          : index === 1
            ? ["Accounts Manager"]
            : ["Purchase Manager", "Finance Contact"];
      const existing = tx
        .all("businessContacts")
        .filter(
          (c) =>
            c.tenantId === tenantId &&
            c.organisationCode === org.organisation.contactCode &&
            c.kind === "PERSON",
        );
      for (const [n, role] of roles.entries()) {
        let person = existing[n];
        if (!person) {
          person = {
            ...org.organisation,
            id: `2a-${prefix}-person-${index}-${n}`,
            contactCode: `PER-FI-${index}-${n}`,
            kind: "PERSON",
            name: index === 0 ? "Ananya Desai" : "Ravi Menon",
            gstin: null,
            organisationCode: org.organisation.contactCode,
            roleTitle: role,
            email: `contact-${index}-${n}@financial-${prefix}.example`,
          };
          if (!tx.get("businessContacts", person.id)) tx.add("businessContacts", person);
          register(person);
        }
        const id = `rel-2a-${prefix}-${index}-${n}`;
        if (!tx.get("contactRelationships", id))
          tx.add("contactRelationships", {
            id,
            tenantId,
            organisationId: org.organisation.contactCode,
            personId: person.contactCode,
            role,
            accounting: role.includes("Finance") || role.includes("Accounts"),
          });
      }
    }
    const shared = tx.all("contactRelationships").find((r) => r.id === `rel-2a-${prefix}-0-1`);
    const delta = organisations[2];
    if (shared && delta && !tx.get("contactRelationships", `rel-2a-${prefix}-shared`))
      tx.add("contactRelationships", {
        ...shared,
        id: `rel-2a-${prefix}-shared`,
        organisationId: delta.organisation.contactCode,
        role: "External Advisor",
        accounting: false,
      });
    const codes = ["LED-342", "LED-343", "LED-401", "LED-502"];
    for (const [index, ledgerId] of codes.entries()) {
      const org = organisations[index < 2 ? 0 : index - 1];
      if (!org) throw new Error("Missing organisation fixture");
      const id = `ledger-2a-${prefix}-${ledgerId}`;
      const sourceId = `src-2a-${prefix}-${instanceId}-${ledgerId}`;
      const ledger: TallyLedger = {
        id,
        tenantId,
        sourceRecordId: sourceId,
        sourceInstanceId: instanceId,
        companyId,
        ledgerId,
        name: org.organisation.name,
        classification: "CUSTOMER",
        gstin: org.organisation.gstin,
        email: org.organisation.email,
        mobile: org.organisation.mobile,
        active: true,
        lastSyncedAt: SYNC,
      };
      if (!tx.get("tallyLedgers", id)) tx.add("tallyLedgers", ledger);
      if (!tx.get("sourceRecords", sourceId)) {
        const record: SourceRecord = {
          id: sourceId,
          tenantId,
          sourceInstanceId: instanceId,
          namespace: companyId,
          sourceObjectType: "CUSTOMER_LEDGER",
          sourceRecordId: ledgerId,
          sourceDisplayName: ledger.name,
          sourceAttributes: {
            gstin: ledger.gstin ?? "",
            email: ledger.email,
            mobile: ledger.mobile,
          },
          sourceStatus: "ACTIVE",
          lastSyncedAt: SYNC,
          version: 1,
        };
        tx.add("sourceRecords", record);
        if (index !== 3) mappingFor(record, org.entity, org.record, index < 2, false);
      }
      const addInvoice = (
        suffix: string,
        amount: number,
        dueDate: string,
        extra: Partial<Invoice> = {},
      ) => {
        const invoice: Invoice = {
          id: `inv-2a-${prefix}-${ledgerId}-${suffix}`,
          tenantId,
          companyId,
          ledgerId,
          number: `${ledgerId}/${suffix}`,
          invoiceDate: "2026-06-01",
          dueDate,
          originalMinor: amount * 100,
          payments: [],
          credits: [],
          currency: "INR",
          cancelled: false,
          ...extra,
        };
        if (!tx.get("invoices", invoice.id)) tx.add("invoices", invoice);
      };
      if (index === 0) {
        addInvoice("01", 600000, "2026-07-01", {
          payments: [
            { amountMinor: 20000000, effectiveDate: "2026-08-01" },
            { amountMinor: 10000000, effectiveDate: "2027-01-01" },
          ],
        });
        addInvoice("02", 450000, "2026-08-15", {
          credits: [{ amountMinor: 5000000, effectiveDate: "2026-09-01" }],
        });
        addInvoice("90-DAY", 50000, "2026-10-01");
        addInvoice("RECENT", 30000, "2026-11-01");
        addInvoice("SETTLED", 80000, "2026-07-01", {
          payments: [{ amountMinor: 8000000, effectiveDate: "2026-08-01" }],
        });
        addInvoice("CANCELLED", 65000, "2026-07-01", { cancelled: true });
        addInvoice("FUTURE-DUE", 25000, "2027-01-15");
        addInvoice("FUTURE-ISSUED", 95000, "2026-07-01", { invoiceDate: "2027-01-01" });
      } else if (index === 1) {
        addInvoice("01", 250000, "2026-07-15");
        addInvoice("02", 200000, "2026-09-01");
      } else if (index === 2) {
        addInvoice("01", 500000, "2026-06-30");
        addInvoice("02", 375000, "2026-09-15");
      } else {
        addInvoice("01", 240000, "2026-07-20");
        addInvoice("02", 180000, "2026-09-20");
      }
    }
    for (const [index, org] of organisations.entries()) {
      const amounts = index === 0 ? [2500000, 2000000] : index === 2 ? [1800000] : [];
      const addDeal = (suffix: string, value: number, status: Deal["status"]) => {
        const id = `deal-2a-${prefix}-${index}-${suffix}`;
        if (!tx.get("deals", id))
          tx.add("deals", {
            id,
            tenantId,
            organisationId: org.organisation.contactCode,
            name: `Commercial opportunity ${index + 1}-${suffix}`,
            valueMinor: value * 100,
            status,
            openedAt: "2026-06-01T10:00:00+05:30",
            closedAt: status === "OPEN" ? null : "2026-11-01T10:00:00+05:30",
            team: "sales-west",
          });
      };
      amounts.forEach((value, n) => addDeal(String(n), value, "OPEN"));
      addDeal("closed", 600000, index === 1 ? "LOST" : "WON");
      addDeal("cancelled", 200000, "CANCELLED");
      const contact = tx
        .all("contactRelationships")
        .find((r) => r.organisationId === org.organisation.contactCode && r.tenantId === tenantId);
      const date = index === 0 ? "2026-12-27" : index === 1 ? "2026-11-18" : "2026-12-29";
      for (const suffix of ["latest", "older", "private", "future"] as const) {
        const id = `interaction-2a-${prefix}-${index}-${suffix}`;
        if (!tx.get("interactions", id))
          tx.add("interactions", {
            id,
            tenantId,
            organisationId: org.organisation.contactCode,
            contactPersonId:
              suffix === "older" && shared ? shared.personId : (contact?.personId ?? null),
            type: "Call",
            at: `${suffix === "older" ? "2026-10-15" : suffix === "future" ? "2027-01-05" : date}T${suffix === "private" ? "18" : "11"}:00:00+05:30`,
            userId: "demo-business-owner",
            summary:
              suffix === "private"
                ? "Confidential negotiation strategy"
                : "Discussed invoice follow-up and customer requirements.",
            visibility: suffix === "private" ? "PRIVATE" : "BUSINESS",
            team: "sales-west",
          });
      }
    }
    const abc = organisations[0];
    if (abc) {
      const id = `assignment-2a-${prefix}-sales`;
      if (!tx.get("accountAssignments", id))
        tx.add("accountAssignments", {
          id,
          tenantId,
          userId: businessUserId("SALES_MANAGER"),
          sourceInstanceId: instanceId,
          companyId,
          ledgerIds: ["LED-342", "LED-343"],
          organisationIds: [abc.organisation.contactCode],
          team: "sales-west",
        });
    }
  }
}
