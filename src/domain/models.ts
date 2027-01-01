/** Domain models. No storage, React or simulation concerns belong here. */

/** ISO-8601 timestamp that always carries an explicit offset or `Z`. */
export type IsoTimestamp = string;

export type RecordStatus = "ACTIVE" | "INACTIVE";
/** Open string types: a new entity or source type is data, not a code change. */
export type EntityTypeCode = string;
export type SourceObjectType = string;

export interface Tenant {
  id: string;
  name: string;
  timezone: string;
}

export interface EntityType {
  id: string;
  code: EntityTypeCode;
  displayName: string;
  description: string;
  defaultOwningApplication: string;
  supportedSourceTypes: SourceObjectType[];
  identityRules: string[];
  status: RecordStatus;
  schemaVersion: string;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export type EntityStatus = "ACTIVE" | "INACTIVE" | "PROVISIONAL" | "ARCHIVED";
export type VerificationStatus = "UNVERIFIED" | "VERIFIED" | "REQUIRES_REVIEW";

export interface MasterSourceReference {
  sourceInstanceId: string;
  sourceObjectType: SourceObjectType;
  sourceRecordId: string;
}

export interface CanonicalEntity {
  id: string;
  displayId: string;
  tenantId: string;
  entityTypeId: string;
  displayName: string;
  /** Source instance that introduced the identity; null when registered by hand. */
  originatingSource: string | null;
  masterSourceReference: MasterSourceReference | null;
  status: EntityStatus;
  verificationStatus: VerificationStatus;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
  createdBy: string;
  version: number;
}

export type SourceProvider = "TEAM_MANAGEMENT" | "BUSINESS_CONTACTS" | "ESSL" | "TALLY";
export type ConnectionStatus = "CONNECTED" | "UNAVAILABLE" | "DISCONNECTED";

export interface SourceInstance {
  id: string;
  tenantId: string;
  provider: SourceProvider;
  applicationName: string;
  connectorName: string | null;
  sourceType: "NATIVE_APPLICATION" | "EXTERNAL_CONNECTOR";
  instanceName: string;
  companyOrNamespace: string;
  connectionStatus: ConnectionStatus;
  lastSuccessfulSync: IsoTimestamp;
  configurationVersion: number;
}

export type SourceAttributes = Record<string, string>;

export interface SourceRecord {
  /** Internal key. Never derived from sourceRecordId alone (BR-12). */
  id: string;
  tenantId: string;
  sourceInstanceId: string;
  namespace: string;
  sourceObjectType: SourceObjectType;
  /** Always a string: leading zeros are significant. */
  sourceRecordId: string;
  sourceDisplayName: string;
  sourceAttributes: SourceAttributes;
  sourceStatus: RecordStatus;
  lastSyncedAt: IsoTimestamp;
  version: number;
}

export type MappingStatus =
  "UNMAPPED" | "SUGGESTED" | "VERIFIED" | "CONFLICT" | "REJECTED" | "INACTIVE";
/** Current status of a source record, derived from its mappings. */
export type OperationalStatus = "UNMAPPED" | "SUGGESTED" | "VERIFIED" | "CONFLICT";

export type MatchingMethod =
  | "EXISTING_VERIFIED_REFERENCE"
  | "EXACT_AUTHORITATIVE_IDENTIFIER"
  | "MULTIPLE_CORROBORATING_ATTRIBUTES"
  | "NAME_SIMILARITY"
  | "MANUAL_SELECTION";

export type EvidenceLabel =
  "STRONG_IDENTIFIER" | "MULTIPLE_ATTRIBUTES" | "SIMILAR_NAME" | "CONFLICTING" | "NONE";

export interface MatchingEvidence {
  label: EvidenceLabel;
  explanation: string;
  /** Values the evidence was computed from; a rejected suggestion only recurs when this changes. */
  fingerprint: string;
}

export interface EntityMapping {
  id: string;
  tenantId: string;
  canonicalEntityId: string;
  sourceRecordId: string;
  mappingStatus: MappingStatus;
  matchingMethod: MatchingMethod;
  matchingEvidence: MatchingEvidence;
  verifiedBy: string | null;
  verifiedAt: IsoTimestamp | null;
  /** Inclusive. Null until verified. */
  effectiveFrom: IsoTimestamp | null;
  /** Exclusive. Null means open-ended. */
  effectiveUntil: IsoTimestamp | null;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
  changeReason: string | null;
  revision: number;
}

export type MappingEventType =
  | "ENTITY_REGISTERED"
  | "MAPPING_SUGGESTED"
  | "MAPPING_CONFIRMED"
  | "SUGGESTION_REJECTED"
  | "MAPPING_MANUALLY_ESTABLISHED"
  | "MAPPING_DEACTIVATED"
  | "MAPPING_CORRECTED";

export interface MappingSnapshot {
  mappingId: string | null;
  status: string;
  entityDisplayId: string | null;
  entityName: string | null;
  effectiveFrom: IsoTimestamp | null;
  effectiveUntil: IsoTimestamp | null;
  revision: number | null;
  /** Present on new Phase 1.1 decisions; earlier immutable events remain untouched. */
  evidence?: MatchingEvidence;
}

/** Append-only. Source and entity labels are captured as they were at the time of the event. */
export interface MappingEvent {
  eventId: string;
  sequence: number;
  tenantId: string;
  mappingId: string | null;
  eventType: MappingEventType;
  previousValue: MappingSnapshot | null;
  newValue: MappingSnapshot | null;
  performedBy: string;
  performedAt: IsoTimestamp;
  reason: string | null;
  correlationId: string;
  sourceInstanceId: string | null;
  sourceApplication: string | null;
  sourceRecordKey: string | null;
  sourceRecordId: string | null;
  sourceDisplayName: string | null;
  entityId: string | null;
  entityDisplayId: string | null;
  entityName: string | null;
}

/* ---- Records owned by other applications (simulated) ---- */

export type EngagementType =
  "Employee" | "Consultant" | "Contractor" | "External Partner Representative";

export interface TeamMember {
  id: string;
  tenantId: string;
  /** Immutable membership identifier, for example TM-287 (BR-17). */
  membershipId: string;
  name: string;
  engagementType: EngagementType;
  status: "Active" | "Resigned";
  department: string | null;
  jobProfile: string;
  reportsTo: string | null;
  affiliatedOrganisation: string | null;
  email: string;
  mobile: string;
}

export interface BusinessContact {
  id: string;
  tenantId: string;
  contactCode: string;
  kind: "ORGANISATION" | "PERSON";
  name: string;
  city: string;
  email: string;
  mobile: string;
  gstin: string | null;
  organisationCode: string | null;
  roleTitle: string | null;
  status: RecordStatus;
}

export interface EsslEmployee {
  id: string;
  tenantId: string;
  sourceInstanceId: string;
  employeeCode: string;
  deviceName: string;
  mobile: string | null;
  department: string | null;
  hrReference: string | null;
  status: RecordStatus;
}
