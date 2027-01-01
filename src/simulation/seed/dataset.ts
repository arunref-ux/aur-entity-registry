import { appendWorkforceDemo } from "./workforce";
import { appendFinancialDemo } from "./financial";
import { SnapshotTx } from "../storage/transaction";
import type { StoreName } from "../storage/schema";
import type { SimulatedUser } from "@/domain/access";
import { evaluateMatch, toEvidence, type MatchEvaluation } from "@/domain/matching";
import type {
  BusinessContact,
  CanonicalEntity,
  EntityMapping,
  EntityType,
  EsslEmployee,
  MappingEvent,
  SourceInstance,
  SourceProvider,
  SourceRecord,
  TeamMember,
} from "@/domain/models";
import {
  contactAttributes,
  esslAttributes,
  teamMemberAttributes,
} from "../adapters/native-applications";
import type { Dataset } from "../storage/schema";
import {
  COASTAL_ORGANISATIONS,
  COASTAL_RECEPTION,
  COASTAL_TEAM,
  SUNRISE_ANNEXE,
  SUNRISE_MAIN_OFFICE,
  SUNRISE_ORGANISATIONS,
  SUNRISE_TEAM,
  type EsslSeed,
  type MemberSeed,
  type OrganisationSeed,
} from "./people";

export const SUNRISE = "tenant-sunrise";
export const COASTAL = "tenant-coastal";
export const DEFAULT_NOW = "2026-12-30T10:00:00+05:30";
const REGISTERED_AT = "2026-04-01T09:00:00+05:30";
const VERIFIED_AT = "2026-04-06T11:30:00+05:30";
const SUGGESTED_AT = "2026-12-28T16:20:00+05:30";
const SEED_ACTOR = "Initial synchronisation";
const SEED_REVIEWER = "Meenakshi Sundaram";

const entityType = (
  code: string,
  displayName: string,
  description: string,
  defaultOwningApplication: string,
  supportedSourceTypes: string[],
  identityRules: string[],
): EntityType => ({
  id: `type-${code.toLowerCase().replace("_", "-")}`,
  code,
  displayName,
  description,
  defaultOwningApplication,
  supportedSourceTypes,
  identityRules,
  status: "ACTIVE",
  schemaVersion: "1.0",
  createdAt: REGISTERED_AT,
  updatedAt: REGISTERED_AT,
});

const ENTITY_TYPES = [
  entityType(
    "TEAM_MEMBER",
    "Team Member",
    "A person's participation in a tenant: employee, consultant, contractor or external partner representative.",
    "Aurumi Team Management",
    ["TEAM_MEMBER", "EMPLOYEE"],
    [
      "The Team Management membership ID is authoritative and immutable.",
      "Email addresses may be reused and never identify a member on their own.",
      "A Team Member is not interchangeable with a Person entity.",
    ],
  ),
  entityType(
    "ORGANISATION",
    "Organisation",
    "A business organisation such as a customer, supplier or partner.",
    "Aurumi Business Contacts",
    ["BUSINESS_ORGANISATION"],
    [
      "GSTIN is a strong identifier when both records hold one.",
      "Trading names are not unique and never establish identity alone.",
    ],
  ),
  entityType(
    "PERSON",
    "Person",
    "A person identity, independent of any team membership.",
    "Aurumi Business Contacts",
    ["CONTACT_PERSON"],
    [
      "A mobile number needs a second agreeing attribute.",
      "A person may also be a team member; the two entities stay separate.",
    ],
  ),
];

const FULL_TENANTS = [SUNRISE, COASTAL];
const CIA_ACTIONS: NonNullable<SimulatedUser["delegation"]>["actions"] = [
  "dashboard.view",
  "entity.view",
  "source.view",
  "mapping.view",
  "mapping.review",
  "history.view",
];

const USERS: SimulatedUser[] = [
  {
    id: "user-admin",
    name: "Aditi Kapoor",
    role: "TENANT_ADMIN",
    roleLabel: "Tenant Administrator",
    tenantIds: FULL_TENANTS,
    delegation: null,
  },
  {
    id: "user-reviewer",
    name: "Rohan Iyer",
    role: "MAPPING_REVIEWER",
    roleLabel: "Mapping Reviewer",
    tenantIds: FULL_TENANTS,
    delegation: null,
  },
  {
    id: "user-viewer",
    name: "Neha Bose",
    role: "VIEWER",
    roleLabel: "Viewer",
    tenantIds: FULL_TENANTS,
    delegation: null,
  },
  {
    id: "user-cia",
    name: "Samir Chawla",
    role: "CIA_SPECIALIST",
    roleLabel: "C.I.A. Implementation Specialist",
    tenantIds: [],
    delegation: {
      tenantId: SUNRISE,
      sourceInstanceIds: ["ESSL-001", "TEAM-001"],
      actions: CIA_ACTIONS,
      validFrom: "2026-12-01T00:00:00+05:30",
      validUntil: "2027-02-01T00:00:00+05:30",
    },
  },
  {
    id: "user-cia-expired",
    name: "Tara D'Costa",
    role: "CIA_SPECIALIST",
    roleLabel: "C.I.A. Specialist (expired)",
    tenantIds: [],
    delegation: {
      tenantId: SUNRISE,
      sourceInstanceIds: ["ESSL-001", "TEAM-001"],
      actions: CIA_ACTIONS,
      validFrom: "2026-09-01T00:00:00+05:30",
      validUntil: "2026-12-01T00:00:00+05:30",
    },
  },
  {
    id: "user-developer",
    name: "Isha Nambiar",
    role: "INTERNAL_DEVELOPER",
    roleLabel: "Aurumi Internal Developer",
    tenantIds: [],
    delegation: null,
  },
];

interface TenantSeed {
  tenantId: string;
  prefix: string;
  emailDomain: string;
  mobilePrefix: string;
  suffix: string;
  team: MemberSeed[];
  essl: { id: string; name: string; namespace: string; records: EsslSeed[] }[];
  organisations: OrganisationSeed[];
}

/** Builds one tenant's records in every simulated application, then the registry's links to them. */
class TenantBuilder {
  readonly instances: SourceInstance[] = [];
  readonly records: SourceRecord[] = [];
  readonly entities: CanonicalEntity[] = [];
  readonly mappings: EntityMapping[] = [];
  readonly events: MappingEvent[] = [];
  readonly members: TeamMember[] = [];
  readonly contacts: BusinessContact[] = [];
  readonly employees: EsslEmployee[] = [];

  constructor(private readonly seed: TenantSeed) {
    const team = this.instance(
      "TEAM_MANAGEMENT",
      `TEAM-${seed.suffix}`,
      "Aurumi Team Management",
      "TEAM",
    );
    const contacts = this.instance(
      "BUSINESS_CONTACTS",
      `CONTACTS-${seed.suffix}`,
      "Aurumi Business Contacts",
      "CONTACTS",
    );
    this.addTeam(team);
    this.addContacts(contacts);
    for (const device of seed.essl)
      this.addEssl(this.instance("ESSL", device.id, device.name, device.namespace), device.records);
    // History is listed by sequence, so sequence must follow time.
    this.events.sort((a, b) => Date.parse(a.performedAt) - Date.parse(b.performedAt));
    this.events.forEach((event, i) => (event.sequence = i + 1));
  }

  private instance(
    provider: SourceProvider,
    id: string,
    instanceName: string,
    companyOrNamespace: string,
  ): SourceInstance {
    const external = provider === "ESSL";
    const instance: SourceInstance = {
      id,
      tenantId: this.seed.tenantId,
      provider,
      applicationName: external ? "eSSL Attendance" : instanceName,
      connectorName: external ? "eSSL Connector" : null,
      sourceType: external ? "EXTERNAL_CONNECTOR" : "NATIVE_APPLICATION",
      instanceName,
      companyOrNamespace,
      connectionStatus: "CONNECTED",
      lastSuccessfulSync: external ? "2026-12-30T09:30:00+05:30" : "2026-12-30T09:45:00+05:30",
      configurationVersion: 1,
    };
    this.instances.push(instance);
    return instance;
  }

  private record(
    instance: SourceInstance,
    sourceObjectType: string,
    sourceRecordId: string,
    sourceDisplayName: string,
    sourceAttributes: Record<string, string>,
    active: boolean,
  ): SourceRecord {
    const record: SourceRecord = {
      id: `src-${this.seed.prefix}-${instance.id}-${sourceObjectType}-${sourceRecordId}`.toLowerCase(),
      tenantId: this.seed.tenantId,
      sourceInstanceId: instance.id,
      namespace: instance.companyOrNamespace,
      sourceObjectType,
      sourceRecordId,
      sourceDisplayName,
      sourceAttributes,
      sourceStatus: active ? "ACTIVE" : "INACTIVE",
      lastSyncedAt: instance.lastSuccessfulSync,
      version: 1,
    };
    this.records.push(record);
    return record;
  }

  private register(instance: SourceInstance, record: SourceRecord, typeCode: string): void {
    const type = ENTITY_TYPES.find((t) => t.code === typeCode);
    if (!type) throw new Error(`Unknown entity type ${typeCode}`);
    const displayId = `ENT-${String(this.entities.length + 1).padStart(3, "0")}`;
    const entity: CanonicalEntity = {
      id: `ent-${this.seed.prefix}-${displayId.slice(4)}`,
      displayId,
      tenantId: this.seed.tenantId,
      entityTypeId: type.id,
      displayName: record.sourceDisplayName,
      originatingSource: instance.id,
      masterSourceReference: {
        sourceInstanceId: instance.id,
        sourceObjectType: record.sourceObjectType,
        sourceRecordId: record.sourceRecordId,
      },
      status: record.sourceStatus,
      verificationStatus: "VERIFIED",
      createdAt: REGISTERED_AT,
      updatedAt: REGISTERED_AT,
      createdBy: SEED_ACTOR,
      version: 1,
    };
    this.entities.push(entity);
    const mapping = this.map(record, entity, "VERIFIED", {
      ...toEvidence(this.evaluate(record, record)),
      explanation: "This is the owning application's own record for the entity.",
    });
    mapping.matchingMethod = "EXISTING_VERIFIED_REFERENCE";
    mapping.verifiedBy = SEED_ACTOR;
    mapping.verifiedAt = mapping.effectiveFrom = mapping.updatedAt = REGISTERED_AT;
    this.event("ENTITY_REGISTERED", record, instance, entity, mapping, REGISTERED_AT, SEED_ACTOR);
  }

  private evaluate(source: SourceRecord, target: SourceRecord): MatchEvaluation {
    return evaluateMatch(
      { name: source.sourceDisplayName, attributes: source.sourceAttributes },
      { name: target.sourceDisplayName, attributes: target.sourceAttributes },
    );
  }

  private map(
    record: SourceRecord,
    entity: CanonicalEntity,
    status: "VERIFIED" | "SUGGESTED" | "CONFLICT",
    evidence: EntityMapping["matchingEvidence"],
  ): EntityMapping {
    const verified = status === "VERIFIED";
    const mapping: EntityMapping = {
      id: `map-${this.seed.prefix}-${String(this.mappings.length + 1).padStart(3, "0")}`,
      tenantId: this.seed.tenantId,
      canonicalEntityId: entity.id,
      sourceRecordId: record.id,
      mappingStatus: status,
      matchingMethod: "MANUAL_SELECTION",
      matchingEvidence: evidence,
      verifiedBy: verified ? SEED_REVIEWER : null,
      verifiedAt: verified ? VERIFIED_AT : null,
      effectiveFrom: verified ? VERIFIED_AT : null,
      effectiveUntil: null,
      createdAt: verified ? VERIFIED_AT : SUGGESTED_AT,
      updatedAt: verified ? VERIFIED_AT : SUGGESTED_AT,
      changeReason: null,
      revision: 1,
    };
    this.mappings.push(mapping);
    return mapping;
  }

  private event(
    eventType: MappingEvent["eventType"],
    record: SourceRecord,
    instance: SourceInstance,
    entity: CanonicalEntity,
    mapping: EntityMapping,
    performedAt: string,
    performedBy: string,
  ): void {
    const n = this.events.length + 1;
    this.events.push({
      eventId: `evt-${this.seed.prefix}-${String(n).padStart(4, "0")}`,
      sequence: n,
      tenantId: this.seed.tenantId,
      mappingId: mapping.id,
      eventType,
      previousValue: null,
      newValue: {
        mappingId: mapping.id,
        status: mapping.mappingStatus,
        entityDisplayId: entity.displayId,
        entityName: entity.displayName,
        effectiveFrom: mapping.effectiveFrom,
        effectiveUntil: null,
        revision: 1,
      },
      performedBy,
      performedAt,
      reason: mapping.matchingEvidence.explanation,
      correlationId: `cor-seed-${this.seed.prefix}`,
      sourceInstanceId: instance.id,
      sourceApplication: instance.applicationName,
      sourceRecordKey: record.id,
      sourceRecordId: record.sourceRecordId,
      sourceDisplayName: record.sourceDisplayName,
      entityId: entity.id,
      entityDisplayId: entity.displayId,
      entityName: entity.displayName,
    });
  }

  private mobile = (index: number): string =>
    `+91 ${this.seed.mobilePrefix} ${String(index).padStart(5, "0")}`;

  private addTeam(instance: SourceInstance): void {
    const { team, tenantId, prefix, emailDomain } = this.seed;
    // The brief's named employees take the first entity IDs, so ENT-002 is TM-288.
    const named = ["TM-287", "TM-288", "TM-289", "TM-290", "TM-291"];
    const rank = (code: string) => (named.includes(code) ? named.indexOf(code) : named.length);
    const ordered =
      tenantId === SUNRISE ? [...team].sort((a, b) => rank(a.code) - rank(b.code)) : team;
    for (const seed of ordered) {
      const member: TeamMember = {
        id: `${prefix}-${seed.code}`.toLowerCase(),
        tenantId,
        membershipId: seed.code,
        name: seed.name,
        engagementType: seed.engagement ?? "Employee",
        status: seed.resigned ? "Resigned" : "Active",
        department: seed.department,
        jobProfile: seed.jobProfile,
        reportsTo: seed.reportsTo,
        affiliatedOrganisation: seed.affiliation ?? null,
        email: `${seed.email}@${emailDomain}`,
        mobile: this.mobile(Number(seed.code.slice(3))),
      };
      this.members.push(member);
      this.register(
        instance,
        this.record(
          instance,
          "TEAM_MEMBER",
          seed.code,
          seed.name,
          teamMemberAttributes(member),
          !seed.resigned,
        ),
        "TEAM_MEMBER",
      );
    }
  }

  private addContacts(instance: SourceInstance): void {
    const { tenantId, prefix, organisations } = this.seed;
    organisations.forEach((seed, i) => {
      const n = String(i + 1).padStart(3, "0");
      const domain = `${seed.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.example`;
      const organisation: BusinessContact = {
        id: `${prefix}-org-${n}`,
        tenantId,
        contactCode: `ORG-${n}`,
        kind: "ORGANISATION",
        name: seed.name,
        city: seed.city,
        email: `office@${domain}`,
        mobile: this.mobile(5000 + i),
        gstin: `SYN${prefix.toUpperCase()}GST${n}`,
        organisationCode: null,
        roleTitle: null,
        status: "ACTIVE",
      };
      const person: BusinessContact = {
        ...organisation,
        id: `${prefix}-per-${n}`,
        contactCode: `PER-${n}`,
        kind: "PERSON",
        name: seed.contact,
        email: `${seed.contact.toLowerCase().replace(/[^a-z]+/g, ".")}@${domain}`,
        mobile: this.mobile(6000 + i),
        gstin: null,
        organisationCode: organisation.contactCode,
        roleTitle: seed.role,
      };
      this.contacts.push(organisation, person);
      const add = (c: BusinessContact, objectType: string, typeCode: string) => {
        const attributes = contactAttributes(c, c.organisationCode ? organisation.name : null);
        const record = this.record(instance, objectType, c.contactCode, c.name, attributes, true);
        if (!seed.unregistered) this.register(instance, record, typeCode);
      };
      add(organisation, "BUSINESS_ORGANISATION", "ORGANISATION");
      add(person, "CONTACT_PERSON", "PERSON");
    });
  }

  private addEssl(instance: SourceInstance, seeds: EsslSeed[]): void {
    const { tenantId, prefix } = this.seed;
    const memberRecord = (code: string) => {
      const record = this.records.find(
        (r) => r.sourceObjectType === "TEAM_MEMBER" && r.sourceRecordId === code,
      );
      const entity = this.entities.find((e) => e.masterSourceReference?.sourceRecordId === code);
      if (!record || !entity) throw new Error(`Seed refers to unknown team member ${code}`);
      return { record, entity };
    };
    for (const seed of seeds) {
      const employee: EsslEmployee = {
        id: `${prefix}-${instance.id}-${seed.code}`.toLowerCase(),
        tenantId,
        sourceInstanceId: instance.id,
        employeeCode: seed.code,
        deviceName: seed.name,
        mobile: seed.mobileOf ? this.mobile(Number(seed.mobileOf.slice(3))) : null,
        department: seed.department ?? null,
        hrReference: seed.hrReference ?? null,
        status: seed.inactive ? "INACTIVE" : "ACTIVE",
      };
      this.employees.push(employee);
      const record = this.record(
        instance,
        "EMPLOYEE",
        seed.code,
        seed.name,
        esslAttributes(employee),
        !seed.inactive,
      );
      const targets = seed.verified ? [seed.verified] : (seed.candidates ?? []);
      const status = seed.verified ? "VERIFIED" : targets.length > 1 ? "CONFLICT" : "SUGGESTED";
      for (const code of targets) {
        const target = memberRecord(code);
        const evaluation = this.evaluate(record, target.record);
        const mapping = this.map(record, target.entity, status, toEvidence(evaluation));
        mapping.matchingMethod = evaluation.method;
        this.event(
          seed.verified ? "MAPPING_CONFIRMED" : "MAPPING_SUGGESTED",
          record,
          instance,
          target.entity,
          mapping,
          mapping.updatedAt,
          seed.verified ? SEED_REVIEWER : SEED_ACTOR,
        );
      }
    }
  }
}

/** Deterministic: the same call always produces the same records. */
export function createDemoDataset(): Dataset {
  const tenants = [
    new TenantBuilder({
      tenantId: SUNRISE,
      prefix: "sun",
      suffix: "001",
      emailDomain: "sunrise-hospitality.example",
      mobilePrefix: "90000",
      team: SUNRISE_TEAM,
      essl: [
        {
          id: "ESSL-001",
          name: "eSSL Attendance - Main Office",
          namespace: "MAIN-OFFICE",
          records: SUNRISE_MAIN_OFFICE,
        },
        {
          id: "ESSL-002",
          name: "eSSL Attendance - Banquet Annexe",
          namespace: "BANQUET-ANNEXE",
          records: SUNRISE_ANNEXE,
        },
      ],
      organisations: SUNRISE_ORGANISATIONS,
    }),
    new TenantBuilder({
      tenantId: COASTAL,
      prefix: "cst",
      suffix: "101",
      emailDomain: "coastal-hotels.example",
      mobilePrefix: "91111",
      team: COASTAL_TEAM,
      essl: [
        {
          id: "ESSL-101",
          name: "eSSL Attendance - Reception",
          namespace: "RECEPTION",
          records: COASTAL_RECEPTION,
        },
      ],
      organisations: COASTAL_ORGANISATIONS,
    }),
  ];
  const dataset: Dataset = {
    workforceEmployment: [],
    workforceGrants: [],
    workforceSchedules: [],
    workforceLeaves: [],
    workforceExceptions: [],
    workforceTasks: [],
    attendancePunches: [],
    attendanceCoverage: [],
    tallyLedgers: [],
    invoices: [],
    deals: [],
    interactions: [],
    contactRelationships: [],
    accountAssignments: [],
    simulation: [
      {
        id: "simulation",
        epoch: 1,
        tenantId: SUNRISE,
        userId: "user-admin",
        now: DEFAULT_NOW,
        latencyMs: 250,
        outages: { ESSL: false, TEAM_MANAGEMENT: false, ACCESS_CONTROL: false },
        docStudioUrl: null,
      },
    ],
    tenants: [
      { id: SUNRISE, name: "Sunrise Hospitality Pvt Ltd", timezone: "Asia/Kolkata" },
      { id: COASTAL, name: "Coastal Hotels Pvt Ltd", timezone: "Asia/Kolkata" },
    ],
    users: structuredClone(USERS),
    entityTypes: structuredClone(ENTITY_TYPES),
    entities: tenants.flatMap((t) => t.entities),
    mappings: tenants.flatMap((t) => t.mappings),
    mappingEvents: tenants.flatMap((t) => t.events),
    sourceInstances: tenants.flatMap((t) => t.instances),
    sourceRecords: tenants.flatMap((t) => t.records),
    teamMembers: tenants.flatMap((t) => t.members),
    businessContacts: tenants.flatMap((t) => t.contacts),
    esslEmployees: tenants.flatMap((t) => t.employees),
  };
  appendFinancialDemo(new SnapshotTx(new Map(Object.entries(dataset) as [StoreName, unknown[]][])));
  appendWorkforceDemo(new SnapshotTx(new Map(Object.entries(dataset) as [StoreName, unknown[]][])));
  return dataset;
}
