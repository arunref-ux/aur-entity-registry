import type { IsoTimestamp } from "./models";
import { toMillis } from "./time";

export const PERMISSIONS = [
  "dashboard.view",
  "entity.view",
  "entity.register",
  "source.view",
  "mapping.view",
  "mapping.review",
  "mapping.manual",
  "mapping.correct",
  "mapping.deactivate",
  "history.view",
  "entityType.view",
  "reference.view",
  "simulation.configure",
  "playground.view",
  "workforce.view",
  "workforce.team",
  "workforce.punches",
  "workforce.schedule",
  "workforce.leave",
  "workforce.exceptions",
  "workforce.tasks",
  "finance.view",
  "finance.contacts",
  "finance.deals",
  "finance.interactions",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export type RoleCode =
  | "TENANT_ADMIN"
  | "MAPPING_REVIEWER"
  | "VIEWER"
  | "CIA_SPECIALIST"
  | "INTERNAL_DEVELOPER"
  | "WORKFORCE_MANAGER"
  | "WORKFORCE_EMPLOYEE"
  | "BUSINESS_OWNER"
  | "ACCOUNTANT"
  | "SALES_MANAGER";

const READ_ONLY: Permission[] = [
  "dashboard.view",
  "entity.view",
  "source.view",
  "mapping.view",
  "history.view",
  "entityType.view",
];

export const ROLE_PERMISSIONS: Record<RoleCode, readonly Permission[]> = {
  TENANT_ADMIN: [
    ...READ_ONLY,
    "entity.register",
    "mapping.review",
    "mapping.manual",
    "mapping.correct",
    "mapping.deactivate",
  ],
  MAPPING_REVIEWER: [...READ_ONLY, "mapping.review", "mapping.manual"],
  VIEWER: READ_ONLY,
  // Upper bound only: the delegation's own action list narrows it further.
  CIA_SPECIALIST: [...READ_ONLY, "mapping.review"],
  INTERNAL_DEVELOPER: [
    "entityType.view",
    "reference.view",
    "simulation.configure",
    "playground.view",
  ],
  WORKFORCE_MANAGER: [
    "entity.view",
    "mapping.view",
    "workforce.view",
    "workforce.team",
    "workforce.punches",
    "workforce.schedule",
    "workforce.leave",
    "workforce.exceptions",
    "workforce.tasks",
  ],
  WORKFORCE_EMPLOYEE: [
    "entity.view",
    "mapping.view",
    "workforce.view",
    "workforce.team",
    "workforce.punches",
    "workforce.schedule",
    "workforce.leave",
    "workforce.exceptions",
    "workforce.tasks",
  ],
  BUSINESS_OWNER: [
    "workforce.view",
    "workforce.team",
    "workforce.punches",
    "workforce.schedule",
    "workforce.leave",
    "workforce.exceptions",
    "workforce.tasks",
    "entity.view",
    "mapping.view",
    "finance.view",
    "finance.contacts",
    "finance.deals",
    "finance.interactions",
  ],
  ACCOUNTANT: ["entity.view", "mapping.view", "finance.view", "finance.contacts"],
  SALES_MANAGER: [
    "entity.view",
    "mapping.view",
    "finance.view",
    "finance.contacts",
    "finance.deals",
    "finance.interactions",
  ],
};

/** Permissions that describe the platform itself and expose no tenant records. */
const PLATFORM_PERMISSIONS: ReadonlySet<Permission> = new Set([
  "entityType.view",
  "reference.view",
  "simulation.configure",
  "playground.view",
]);

export interface Delegation {
  tenantId: string;
  sourceInstanceIds: string[];
  actions: Permission[];
  validFrom: IsoTimestamp;
  /** Exclusive. */
  validUntil: IsoTimestamp;
}

export interface SimulatedUser {
  id: string;
  name: string;
  role: RoleCode;
  roleLabel: string;
  tenantIds: string[];
  delegation: Delegation | null;
}

export type InstanceScope = "ALL" | readonly string[];

export interface AccessDecision {
  allowed: boolean;
  reason: string;
  scope: InstanceScope;
}

const deny = (reason: string): AccessDecision => ({ allowed: false, reason, scope: [] });

/** Deny by default: every path that is not an explicit grant ends in a denial. */
export function decideAccess(
  user: SimulatedUser | undefined,
  tenantId: string,
  permission: Permission,
  now: IsoTimestamp,
): AccessDecision {
  if (!user) return deny("Unknown user.");
  if (!ROLE_PERMISSIONS[user.role].includes(permission))
    return deny(`${user.roleLabel} is not entitled to this operation.`);

  if (user.role === "CIA_SPECIALIST") {
    const grant = user.delegation;
    if (!grant || grant.tenantId !== tenantId) return deny("No delegation exists for this tenant.");
    const at = toMillis(now);
    if (at < toMillis(grant.validFrom)) return deny("The delegated access is not yet valid.");
    if (at >= toMillis(grant.validUntil)) return deny("The delegated access has expired.");
    if (!grant.actions.includes(permission))
      return deny("The delegation does not include this action.");
    return { allowed: true, reason: "Granted by delegation.", scope: grant.sourceInstanceIds };
  }

  if (PLATFORM_PERMISSIONS.has(permission))
    return { allowed: true, reason: "Granted by role.", scope: "ALL" };
  if (!user.tenantIds.includes(tenantId)) return deny("You are not a member of this tenant.");
  return { allowed: true, reason: "Granted by role.", scope: "ALL" };
}

export const inScope = (scope: InstanceScope, instanceId: string | null): boolean =>
  scope === "ALL" || (instanceId !== null && scope.includes(instanceId));
