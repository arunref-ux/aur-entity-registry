import type { ApiResponse, RequestOptions } from "./api";
import type {
  AttendanceCoverage,
  AttendancePunch,
  LeaveIndicator,
  WorkforceException,
  WorkforceInput,
  WorkforceMember,
  WorkforceQuery,
  WorkforceResult,
  WorkforceSchedule,
  WorkforceScope,
  WorkforceTask,
} from "@/domain/workforce";
type Reply<T> = Promise<ApiResponse<T>>;
export interface WorkforceAccessControl {
  getWorkforceScope(input: WorkforceQuery, options?: RequestOptions): Reply<WorkforceScope>;
}
export interface WorkforceTeamManagement {
  getWorkforceMembers(input: WorkforceQuery, options?: RequestOptions): Reply<WorkforceMember[]>;
}
export interface WorkforceEssl {
  getPunches(
    input: WorkforceQuery,
    options?: RequestOptions,
  ): Reply<{
    punches: AttendancePunch[];
    coverage: AttendanceCoverage[];
    identities: { sourceInstanceId: string; namespace: string; sourceRecordId: string }[];
  }>;
}
export interface AttendanceLeaveService {
  getSchedules(input: WorkforceQuery, options?: RequestOptions): Reply<WorkforceSchedule[]>;
  getApprovedLeave(input: WorkforceQuery, options?: RequestOptions): Reply<LeaveIndicator[]>;
  getExceptions(input: WorkforceQuery, options?: RequestOptions): Reply<WorkforceException[]>;
}
export interface TasksCalendarService {
  getTasks(input: WorkforceQuery, options?: RequestOptions): Reply<WorkforceTask[]>;
}
export interface WorkforceIntelligenceService {
  run(input: WorkforceInput, options?: RequestOptions): Reply<WorkforceResult>;
}
