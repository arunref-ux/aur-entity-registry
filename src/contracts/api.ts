/** Transport-level contract shared by every service. */

export interface ApiResponse<T> {
  requestId: string;
  correlationId: string;
  status: number;
  data: T;
}

export type ApiErrorCode =
  | "ACCESS_DENIED"
  | "ACCESS_CONTROL_UNAVAILABLE"
  | "SOURCE_UNAVAILABLE"
  | "NOT_FOUND"
  | "VALIDATION_FAILED"
  | "INCOMPATIBLE_TYPE"
  | "STALE_REVISION"
  | "DUPLICATE_MAPPING"
  | "CONTEXT_CHANGED"
  | "INTERNAL_ERROR";

const STATUS: Record<ApiErrorCode, number> = {
  ACCESS_DENIED: 403,
  ACCESS_CONTROL_UNAVAILABLE: 503,
  SOURCE_UNAVAILABLE: 503,
  NOT_FOUND: 404,
  VALIDATION_FAILED: 422,
  INCOMPATIBLE_TYPE: 422,
  STALE_REVISION: 409,
  DUPLICATE_MAPPING: 409,
  CONTEXT_CHANGED: 409,
  INTERNAL_ERROR: 500,
};

export class ApiError extends Error {
  readonly status: number;
  requestId = "";
  correlationId = "";
  constructor(
    readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = STATUS[code];
  }
}

declare const callContextBrand: unique symbol;
/** Opaque handle passed between services; production adapters replace it with forwarded headers. */
export interface CallContext {
  readonly [callContextBrand]?: never;
  readonly tenantId: string;
  readonly userId: string;
  readonly now: string;
  readonly epoch: number;
  readonly correlationId: string;
  /** Issued only for controlled, read-only synthetic business execution. */
  readonly demonstration?: {
    readonly condition:
      | import("@/domain/financial").PlaygroundCondition
      | import("@/domain/workforce").WorkforceCondition;
    readonly workforce?: import("@/domain/workforce").WorkforceScope;
    readonly organisationIds: readonly string[] | null;
  };
}

export interface RequestOptions {
  correlationId?: string;
  /** Set only by services calling other services on behalf of the same request. */
  upstream?: CallContext;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ListQuery {
  search?: string | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
  sort?: string | undefined;
  direction?: "asc" | "desc" | undefined;
}
