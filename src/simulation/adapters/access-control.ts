import { ApiError, type CallContext, type RequestOptions } from "@/contracts/api";
import type { AccessControlService } from "@/contracts/services";
import { decideAccess, PERMISSIONS, type InstanceScope, type Permission } from "@/domain/access";
import type { SimulationRuntime } from "../runtime";

export function createAccessControl(runtime: SimulationRuntime): AccessControlService {
  const access: AccessControlService = {
    getWorkforceScope: (input, options) =>
      runtime.call(options, async (ctx, downstream) => {
        await authorise(access, "workforce.view", downstream);
        if (!ctx.demonstration?.workforce || input.asOf !== ctx.now)
          throw new ApiError(
            "ACCESS_DENIED",
            "Workforce services require a controlled common reporting instant.",
          );
        // Detached copy: changing a response never changes the permissions of the issued context.
        const { memberIds, externalKeys, managerId } = ctx.demonstration.workforce;
        return {
          memberIds: memberIds && [...memberIds],
          externalKeys: externalKeys && [...externalKeys],
          managerId,
        };
      }),
    getBusinessScope: (input, options) =>
      runtime.call(options, async (ctx, downstream) => {
        await authorise(access, "finance.view", downstream);
        if (!ctx.demonstration)
          throw new ApiError(
            "ACCESS_DENIED",
            "Financial services require a controlled demonstration context.",
          );
        return runtime.read(ctx, ["users", "accountAssignments", "sourceInstances"], (tx) => {
          const instance = tx.get("sourceInstances", input.sourceInstanceId);
          if (
            !instance ||
            instance.tenantId !== ctx.tenantId ||
            instance.provider !== "TALLY" ||
            instance.companyOrNamespace !== input.companyId
          )
            throw new ApiError("NOT_FOUND", "Unknown accounting company in this context.");
          if (tx.get("users", ctx.userId)?.role !== "SALES_MANAGER")
            return { ledgerIds: null, organisationIds: null, team: null };
          const assignment = tx
            .all("accountAssignments")
            .find(
              (a) =>
                a.tenantId === ctx.tenantId &&
                a.userId === ctx.userId &&
                a.companyId === input.companyId &&
                a.sourceInstanceId === input.sourceInstanceId,
            );
          return {
            ledgerIds: assignment?.ledgerIds ?? [],
            organisationIds: assignment?.organisationIds ?? [],
            team: assignment?.team ?? null,
          };
        });
      }),
    evaluate: ({ permission }, options) =>
      runtime.call(options, async (ctx) => {
        await runtime.assertAvailable("ACCESS_CONTROL", ctx);
        return runtime.read(ctx, ["users"], (tx) =>
          decideAccess(tx.get("users", ctx.userId), ctx.tenantId, permission, ctx.now),
        );
      }),
    getEffectivePermissions: (options) =>
      runtime.call(options, async (ctx) => {
        await runtime.assertAvailable("ACCESS_CONTROL", ctx);
        return runtime.read(ctx, ["users"], (tx) => {
          const user = tx.get("users", ctx.userId);
          return PERMISSIONS.filter((p) => decideAccess(user, ctx.tenantId, p, ctx.now).allowed);
        });
      }),
  };
  return access;
}

/** Business delegation uses scoped operations only; general registry and mapping reads are refused. */
export function denyGeneralDelegatedRead(ctx: CallContext): void {
  if (ctx.demonstration)
    throw new ApiError(
      "ACCESS_DENIED",
      "General registry operations are not available in business demonstrations.",
    );
}

/** Every protected operation starts here. Returns the source instances the actor may see. */
export async function authorise(
  access: AccessControlService,
  permission: Permission,
  downstream: RequestOptions,
): Promise<InstanceScope> {
  const { data } = await access.evaluate({ permission }, downstream);
  if (!data.allowed) throw new ApiError("ACCESS_DENIED", data.reason);
  return data.scope;
}
