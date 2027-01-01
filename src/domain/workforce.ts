import { calendarDate, type ExecutionStep } from "./financial";
export type WorkforcePersona =
  "BUSINESS_OWNER" | "WORKFORCE_MANAGER" | "WORKFORCE_EMPLOYEE" | "ACCOUNTANT";
export type WorkforceCondition =
  | "NORMAL"
  | "ESSL"
  | "ESSL_STALE"
  | "ENTITY_REGISTRY"
  | "ATTENDANCE_LEAVE"
  | "LEAVE"
  | "TASKS_CALENDAR"
  | "TEAM_MANAGEMENT"
  | "ACCESS_CONTROL"
  | "NATIVE_ONLY";
export type WorkforceQuestionId = "WI-01" | "WI-02" | "WI-03" | "WI-04" | "WI-05";
export const WORKFORCE_QUESTIONS: { id: WorkforceQuestionId; text: string }[] = [
  { id: "WI-01", text: "Who checked in today?" },
  { id: "WI-02", text: "Who was scheduled to work today but hasn't checked in?" },
  {
    id: "WI-03",
    text: "Who was expected on-site today and has no approved explanation for missing check-in?",
  },
  { id: "WI-04", text: "Who is on leave today and has critical tasks due today?" },
  { id: "WI-05", text: "Which of my direct reports haven't checked in today?" },
];
export interface WorkforceQuery {
  asOf: string;
  directReports?: boolean;
}
export interface WorkforceEmployment {
  id: string;
  tenantId: string;
  memberId: string;
  validFrom: string;
  validUntil: string | null;
  managerId: string | null;
}
export interface WorkforceMember {
  memberId: string;
  name: string;
  department: string | null;
  managerId: string | null;
  validFrom: string;
  validUntil: string | null;
}
export interface WorkforceGrant {
  id: string;
  tenantId: string;
  userId: string;
  memberIds: string[] | null;
  externalKeys: string[] | null;
  managerId: string | null;
  validFrom: string;
  validUntil: string | null;
}
export interface WorkforceScope {
  memberIds: readonly string[] | null;
  externalKeys: readonly string[] | null;
  managerId: string | null;
}
export interface WorkforceSchedule {
  id: string;
  tenantId: string;
  memberId: string;
  date: string;
  start: string;
  end: string;
  graceMinutes: number;
  working: boolean;
  onSite: boolean;
  sourceInstanceIds: string[];
}
export interface WorkforceLeave {
  id: string;
  tenantId: string;
  memberId: string;
  fromDate: string;
  untilDate: string;
  approved: boolean;
  confidentialReason: string;
}
export interface LeaveIndicator {
  memberId: string;
  approved: boolean;
}
export interface WorkforceException {
  id: string;
  tenantId: string;
  memberId: string;
  from: string;
  until: string;
  approved: boolean;
  kind: "OFF_SITE";
}
export interface WorkforceTask {
  id: string;
  tenantId: string;
  memberId: string;
  title: string;
  dueDate: string;
  priority: "CRITICAL" | "NORMAL";
  completed: boolean;
}
export interface AttendancePunch {
  id: string;
  tenantId: string;
  sourceInstanceId: string;
  namespace: string;
  sourceObjectType: "EMPLOYEE";
  sourceRecordId: string;
  at: string;
  kind: "IN" | "OUT";
}
export interface AttendanceCoverage {
  id: string;
  tenantId: string;
  sourceInstanceId: string;
  namespace: string;
  from: string;
  through: string;
  available: boolean;
}
export interface WorkforceInput extends WorkforceQuery {
  tenantId: string;
  persona: WorkforcePersona;
  questionId: WorkforceQuestionId;
  condition: WorkforceCondition;
}
export interface WorkforceRow {
  member: WorkforceMember;
  outcome:
    | "CHECKED_IN"
    | "MISSING_CHECK_IN"
    | "UNEXPLAINED_MISSING"
    | "APPROVED_LEAVE"
    | "APPROVED_OFF_SITE"
    | "LEAVE_CRITICAL_TASK"
    | "UNASSESSED";
  checkIn: string | null;
  evidence: string[];
  tasks: WorkforceTask[];
}
export interface UnresolvedPunch {
  punch: AttendancePunch;
  reason: string;
  recordKey: string | null;
}
export interface WorkforceResult {
  input: WorkforceInput;
  status: "COMPLETE" | "PARTIAL" | "UNAVAILABLE" | "RESTRICTED";
  summary: string;
  rows: WorkforceRow[];
  unresolved: UnresolvedPunch[];
  coverage: AttendanceCoverage[];
  trace: ExecutionStep[];
  qualifications: string[];
  correlationId: string;
  matchedCount: number;
  unassessedCount: number;
}
export const externalKey = (instance: string, namespace: string, recordId: string) =>
  JSON.stringify([instance, namespace, "EMPLOYEE", recordId]);
export const within = (at: string, from: string, until: string | null) =>
  Date.parse(at) >= Date.parse(from) && (until === null || Date.parse(at) < Date.parse(until));
export const shiftStarted = (s: WorkforceSchedule, at: string) =>
  s.working && Date.parse(at) >= Date.parse(s.start) + s.graceMinutes * 60_000;
/** Local midnight of the reporting day; both demonstration tenants use Asia/Kolkata. */
export const reportingDayStart = (asOf: string) => `${calendarDate(asOf)}T00:00:00+05:30`;
/** Usable from local midnight through the reporting instant. */
export const coversReportingDay = (c: AttendanceCoverage, asOf: string) =>
  c.available &&
  Date.parse(c.from) <= Date.parse(reportingDayStart(asOf)) &&
  Date.parse(c.through) >= Date.parse(asOf);
