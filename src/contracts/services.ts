import type {
  WorkforceAccessControl,
  WorkforceTeamManagement,
  WorkforceEssl,
  AttendanceLeaveService,
  TasksCalendarService,
  WorkforceIntelligenceService,
} from "./workforce";
import type {
  DealsService,
  FinancialAccessControl,
  FinancialBusinessContacts,
  ShopTalkService,
  SimulatedIntelligenceService,
  TallyConnectorService,
} from "./financial";
import type { Permission, AccessDecision, SimulatedUser } from "@/domain/access";
import type { FieldComparison, MatchEvaluation } from "@/domain/matching";
import type {
  BusinessContact,
  CanonicalEntity,
  EntityMapping,
  EntityType,
  EntityTypeCode,
  EsslEmployee,
  IsoTimestamp,
  MappingEvent,
  OperationalStatus,
  SourceAttributes,
  SourceInstance,
  SourceProvider,
  SourceRecord,
  TeamMember,
  Tenant,
} from "@/domain/models";
import type { ApiResponse, ListQuery, Page, RequestOptions } from "./api";

type Reply<T> = Promise<ApiResponse<T>>;
type Opt = string | undefined;

/* ---- Views ---- */

export interface EntityView {
  entity: CanonicalEntity;
  entityType: EntityType;
  originatingSourceName: string | null;
  masterReference: string | null;
  verifiedSourceLinks: number;
}

export interface MappingCandidate {
  mapping: EntityMapping;
  entity: EntityView;
}

export interface SourceRecordView {
  record: SourceRecord;
  instance: SourceInstance;
  mappingStatus: OperationalStatus;
  /** Effective verified target only. A suggestion never appears here (BR-09). */
  linked: MappingCandidate | null;
  pending: MappingCandidate[];
  history: MappingCandidate[];
  compatibleTypes: EntityTypeCode[];
  lastReviewedAt: IsoTimestamp | null;
  concurrencyToken: string;
  /** Actual native owner association, independent of the selected comparison target. */
  nativeMasterEntityId: string | null;
}

export interface SourceRecordQuery extends ListQuery {
  application?: Opt;
  instanceId?: Opt;
  namespace?: Opt;
  entityType?: Opt;
  mappingStatus?: Opt;
  sourceStatus?: Opt;
  connection?: Opt;
  sourceType?: Opt;
}

export type StatusCounts = Record<"ALL" | OperationalStatus, number>;
export interface SourceRecordPage extends Page<SourceRecordView> {
  /** Counts for the same filters with the mapping status filter left out. */
  counts: StatusCounts;
}

export interface EntityQuery extends ListQuery {
  entityType?: Opt;
  application?: Opt;
  status?: Opt;
  verification?: Opt;
}

export interface EntityMappingsView {
  verified: { mapping: EntityMapping; source: SourceRecordView }[];
  suggested: { mapping: EntityMapping; source: SourceRecordView }[];
  historical: { mapping: EntityMapping; source: SourceRecordView }[];
}

export interface HistoryQuery extends ListQuery {
  from?: Opt;
  until?: Opt;
  eventType?: Opt;
  application?: Opt;
  performedBy?: Opt;
  entityId?: Opt;
}
export interface HistoryPage extends Page<MappingEvent> {
  performers: string[];
}

export interface DashboardSummary {
  totalEntities: number;
  activeRecords: number;
  connectedInstances: number;
  totalInstances: number;
  counts: StatusCounts;
  eligibleActive: number;
  verifiedActive: number;
  coveragePercent: number | null;
  lastSuccessfulSync: IsoTimestamp | null;
  instances: {
    instance: SourceInstance;
    counts: StatusCounts;
    eligibleActive: number;
    verifiedActive: number;
    coveragePercent: number | null;
  }[];
  attention: SourceRecordView[];
  recentChanges: MappingEvent[];
}

export interface Freshness {
  mode: "LIVE" | "CACHED";
  asOf: IsoTimestamp;
  message: string | null;
}

export interface NativeDetails {
  owningApplication: string;
  nativeId: string;
  name: string;
  attributes: SourceAttributes;
  /** Permitted descriptive information, ready to display. */
  details: { label: string; value: string }[];
}

export interface MappingComparison {
  source: SourceRecordView;
  sourceAttributes: SourceAttributes;
  sourceFreshness: Freshness;
  target: EntityView;
  targetNative: NativeDetails | null;
  targetNotice: string | null;
  evaluation: MatchEvaluation;
}

export interface TargetCandidate {
  entity: EntityView;
  native: NativeDetails | null;
  evaluation: MatchEvaluation;
}

/* ---- Commands ---- */

export interface ConfirmMappingInput {
  mappingId: string;
  expectedRevision: number;
  effectiveFrom?: IsoTimestamp | undefined;
  reason?: string | undefined;
  reviewedFingerprint?: string | undefined;
}
export interface RejectMappingInput {
  mappingId: string;
  expectedRevision: number;
  reason: string;
}
export interface ManualMappingInput {
  sourceRecordId: string;
  entityId: string;
  reason: string;
  concurrencyToken: string;
  reviewedFingerprint?: string | undefined;
  effectiveFrom?: IsoTimestamp | undefined;
  /** Must be true to replace an effective verified mapping. */
  replaceVerified?: boolean | undefined;
}
export interface DeactivateMappingInput {
  mappingId: string;
  expectedRevision: number;
  effectiveUntil: IsoTimestamp;
  reason: string;
}
export interface RegisterProvisionalInput {
  entityTypeCode: EntityTypeCode;
  displayName: string;
  reason: string;
  sourceRecordId?: string | undefined;
}
export interface ResolveInput {
  sourceInstanceId: string;
  sourceObjectType: string;
  sourceRecordIds: string[];
  namespace?: string | undefined;
  asOf?: IsoTimestamp | undefined;
}
export interface ResolveResult {
  sourceRecordId: string;
  resolutionStatus: "RESOLVED" | "UNRESOLVED" | "NOT_FOUND" | "RESTRICTED";
  mappingStatus: OperationalStatus | null;
  entityId: string | null;
  entityInternalId: string | null;
}

/* ---- Services: replace an implementation with a FastAPI client to go live ---- */

export interface WorkforceAssociationCoverage {
  memberId: string;
  complete: boolean;
  /** Authorised verified sources only. */
  sources: { sourceInstanceId: string; namespace: string }[];
}

export interface EntityRegistryService {
  listEntityTypes(options?: RequestOptions): Reply<EntityType[]>;
  listEntities(query: EntityQuery, options?: RequestOptions): Reply<Page<EntityView>>;
  getEntity(id: string, options?: RequestOptions): Reply<EntityView>;
  getEntityMappings(id: string, options?: RequestOptions): Reply<EntityMappingsView>;
  getNativeDetails(id: string, options?: RequestOptions): Reply<NativeDetails | null>;
  registerProvisional(input: RegisterProvisionalInput, options?: RequestOptions): Reply<EntityView>;
  resolve(input: ResolveInput, options?: RequestOptions): Reply<{ results: ResolveResult[] }>;
  /**
   * Whether the caller's authorised external keys cover every association of each permitted member
   * during the reporting day. Never identifies a key, association or activity outside scope.
   */
  getWorkforceAssociationCoverage(
    input: { asOf: string; memberIds: string[] },
    options?: RequestOptions,
  ): Reply<WorkforceAssociationCoverage[]>;
  getDashboardSummary(options?: RequestOptions): Reply<DashboardSummary>;
}

export interface EntityMappingService {
  listMappings(query: SourceRecordQuery, options?: RequestOptions): Reply<SourceRecordPage>;
  getMapping(id: string, options?: RequestOptions): Reply<EntityMapping>;
  compare(
    sourceRecordId: string,
    entityId: string,
    options?: RequestOptions,
  ): Reply<MappingComparison>;
  searchTargets(
    input: { sourceRecordId: string; search: string; entityType?: string | undefined },
    options?: RequestOptions,
  ): Reply<TargetCandidate[]>;
  confirm(input: ConfirmMappingInput, options?: RequestOptions): Reply<EntityMapping>;
  reject(input: RejectMappingInput, options?: RequestOptions): Reply<EntityMapping>;
  establishManual(input: ManualMappingInput, options?: RequestOptions): Reply<EntityMapping>;
  deactivate(input: DeactivateMappingInput, options?: RequestOptions): Reply<EntityMapping>;
  /** Re-runs the deterministic rules for unmapped records. Never verifies anything. */
  refreshSuggestions(
    options?: RequestOptions,
  ): Reply<{ checked: number; suggested: number; conflicts: number; suppressed: number }>;
}

export interface ConnectorRegistryService {
  listSourceInstances(options?: RequestOptions): Reply<SourceInstance[]>;
  listSourceRecords(query: SourceRecordQuery, options?: RequestOptions): Reply<SourceRecordPage>;
  getSourceRecord(
    id: string,
    options?: RequestOptions,
  ): Reply<{ view: SourceRecordView; attributes: SourceAttributes; freshness: Freshness }>;
}

/** Implemented by every application that owns source records. */
export interface SourceRecordProvider {
  readonly provider: SourceProvider;
  readLive(record: SourceRecord, options: RequestOptions): Reply<NativeDetails>;
  /** Batch form used when comparing many candidates. */
  readLiveMany(records: SourceRecord[], options: RequestOptions): Reply<Map<string, NativeDetails>>;
}

export interface TeamManagementService extends SourceRecordProvider, WorkforceTeamManagement {
  listTeamMembers(options?: RequestOptions): Reply<TeamMember[]>;
  getTeamMember(membershipId: string, options?: RequestOptions): Reply<TeamMember>;
}
export interface BusinessContactsService extends SourceRecordProvider, FinancialBusinessContacts {
  listContacts(options?: RequestOptions): Reply<BusinessContact[]>;
  getContact(contactCode: string, options?: RequestOptions): Reply<BusinessContact>;
}
export interface ESSLConnectorService extends SourceRecordProvider, WorkforceEssl {
  listEmployees(sourceInstanceId: string, options?: RequestOptions): Reply<EsslEmployee[]>;
}

export interface AccessControlService extends FinancialAccessControl, WorkforceAccessControl {
  evaluate(input: { permission: Permission }, options?: RequestOptions): Reply<AccessDecision>;
  getEffectivePermissions(options?: RequestOptions): Reply<Permission[]>;
}

export interface AuditService {
  listHistory(query: HistoryQuery, options?: RequestOptions): Reply<HistoryPage>;
  getEvent(eventId: string, options?: RequestOptions): Reply<MappingEvent>;
}

export interface ImplementationReferenceService {
  getReference(
    options?: RequestOptions,
  ): Reply<{ version: string; markdown: string; docStudioUrl: string | null }>;
}

/* ---- Development facility only. Has no production counterpart. ---- */

export type OutageTarget = "ESSL" | "TEAM_MANAGEMENT" | "ACCESS_CONTROL";
export interface SimulationState {
  id: "simulation";
  epoch: number;
  tenantId: string;
  userId: string;
  now: IsoTimestamp;
  latencyMs: number;
  outages: Record<OutageTarget, boolean>;
  docStudioUrl: string | null;
}
export interface SimulationSnapshot {
  state: SimulationState;
  tenants: Tenant[];
  users: SimulatedUser[];
  storage: string;
  schemaVersion: number;
}
export type SimulationSettingsPatch = Partial<
  Pick<SimulationState, "now" | "latencyMs" | "outages" | "docStudioUrl">
>;
export interface SimulationControlService {
  getSnapshot(): Promise<SimulationSnapshot>;
  switchContext(input: { tenantId?: string; userId?: string }): Promise<SimulationSnapshot>;
  updateSettings(patch: SimulationSettingsPatch): Promise<SimulationSnapshot>;
  /** Open to every persona so an outage can never lock the simulation. */
  restoreServices(): Promise<SimulationSnapshot>;
  resetDemoData(): Promise<SimulationSnapshot>;
}

export interface Services {
  workforceIntelligence: WorkforceIntelligenceService;
  attendanceLeave: AttendanceLeaveService;
  tasksCalendar: TasksCalendarService;
  tally: TallyConnectorService;
  deals: DealsService;
  shopTalk: ShopTalkService;
  intelligence: SimulatedIntelligenceService;
  entityRegistry: EntityRegistryService;
  entityMapping: EntityMappingService;
  teamManagement: TeamManagementService;
  businessContacts: BusinessContactsService;
  essl: ESSLConnectorService;
  connectorRegistry: ConnectorRegistryService;
  accessControl: AccessControlService;
  audit: AuditService;
  implementationReference: ImplementationReferenceService;
  simulation: SimulationControlService;
}

export type { FieldComparison };
