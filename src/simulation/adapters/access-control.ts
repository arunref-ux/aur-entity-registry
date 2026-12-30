import { ApiError, type RequestOptions } from "@/contracts/api";
import type { AccessControlService } from "@/contracts/services";
import { decideAccess, PERMISSIONS, type InstanceScope, type Permission } from "@/domain/access";
import type { SimulationRuntime } from "../runtime";

export function createAccessControl(runtime: SimulationRuntime): AccessControlService {
  return {
    evaluate: ({ permission }, options) =>
      runtime.call(options, async (ctx) => {
        await runtime.assertAvailable("ACCESS_CONTROL");
        return runtime.read(ctx, ["users"], (tx) =>
          decideAccess(tx.get("users", ctx.userId), ctx.tenantId, permission, ctx.now),
        );
      }),
    getEffectivePermissions: (options) =>
      runtime.call(options, async (ctx) => {
        await runtime.assertAvailable("ACCESS_CONTROL");
        return runtime.read(ctx, ["users"], (tx) => {
          const user = tx.get("users", ctx.userId);
          return PERMISSIONS.filter((p) => decideAccess(user, ctx.tenantId, p, ctx.now).allowed);
        });
      }),
  };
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
