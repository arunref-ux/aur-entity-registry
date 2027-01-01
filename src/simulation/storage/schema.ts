import type {
  WorkforceEmployment,
  WorkforceGrant,
  WorkforceSchedule,
  WorkforceLeave,
  WorkforceException,
  WorkforceTask,
  AttendancePunch,
  AttendanceCoverage,
} from "@/domain/workforce";
import type {
  AccountAssignment,
  ContactRelationship,
  Deal,
  Interaction,
  Invoice,
  TallyLedger,
} from "@/domain/financial";
import type { SimulatedUser } from "@/domain/access";
import type {
  BusinessContact,
  CanonicalEntity,
  EntityMapping,
  EntityType,
  EsslEmployee,
  MappingEvent,
  SourceInstance,
  SourceRecord,
  TeamMember,
  Tenant,
} from "@/domain/models";
import type { SimulationState } from "@/contracts/services";

export interface StorageMeta {
  id: "schema";
  version: number;
  seededAt: string;
}

/** One collection per owning application. Adapters touch only the collections they own. */
export interface StoreRecords {
  workforceEmployment: WorkforceEmployment;
  workforceGrants: WorkforceGrant;
  workforceSchedules: WorkforceSchedule;
  workforceLeaves: WorkforceLeave;
  workforceExceptions: WorkforceException;
  workforceTasks: WorkforceTask;
  attendancePunches: AttendancePunch;
  attendanceCoverage: AttendanceCoverage;
  tallyLedgers: TallyLedger;
  invoices: Invoice;
  deals: Deal;
  interactions: Interaction;
  contactRelationships: ContactRelationship;
  accountAssignments: AccountAssignment;
  meta: StorageMeta;
  simulation: SimulationState;
  tenants: Tenant;
  // Access Control
  users: SimulatedUser;
  // Entity Registry
  entityTypes: EntityType;
  entities: CanonicalEntity;
  mappings: EntityMapping;
  mappingEvents: MappingEvent;
  // Connector Registry
  sourceInstances: SourceInstance;
  sourceRecords: SourceRecord;
  // Team Management, Business Contacts, eSSL
  teamMembers: TeamMember;
  businessContacts: BusinessContact;
  esslEmployees: EsslEmployee;
}
export type StoreName = keyof StoreRecords;

export const STORE_NAMES: StoreName[] = [
  "workforceEmployment",
  "workforceGrants",
  "workforceSchedules",
  "workforceLeaves",
  "workforceExceptions",
  "workforceTasks",
  "attendancePunches",
  "attendanceCoverage",
  "tallyLedgers",
  "invoices",
  "deals",
  "interactions",
  "contactRelationships",
  "accountAssignments",
  "meta",
  "simulation",
  "tenants",
  "users",
  "entityTypes",
  "entities",
  "mappings",
  "mappingEvents",
  "sourceInstances",
  "sourceRecords",
  "teamMembers",
  "businessContacts",
  "esslEmployees",
];
export const keyPathOf = (store: StoreName): string =>
  store === "mappingEvents" ? "eventId" : "id";

export type Dataset = { [S in Exclude<StoreName, "meta">]: StoreRecords[S][] };
