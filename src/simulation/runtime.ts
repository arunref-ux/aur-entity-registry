import { workforceUserId } from "./seed/workforce";
import { within, type WorkforcePersona, type WorkforceCondition } from "@/domain/workforce";
import { ApiError, type ApiResponse, type CallContext, type RequestOptions } from "@/contracts/api";
import type { BusinessPersona, PlaygroundCondition } from "@/domain/financial";
import { businessUserId, DEMO_TENANTS } from "./seed/financial";
import type { OutageTarget, SimulationState } from "@/contracts/services";
import type { StoreName } from "./storage/schema";
import type { ReadTx, StorageDriver, WriteTx } from "./storage/transaction";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function readState(tx: ReadTx): SimulationState {
  const state = tx.get("simulation", "simulation");
  if (!state) throw new ApiError("INTERNAL_ERROR", "The simulation is not initialised.");
  return state;
}

/**
 * Plays the part of the HTTP layer and API gateway: identifiers, latency, the authenticated
 * context, and rejection of work started under a context that is no longer active.
 */
export class SimulationRuntime {
  private readonly issued = new WeakSet<CallContext>();
  constructor(readonly driver: StorageDriver) {}

  async call<T>(
    options: RequestOptions | undefined,
    handler: (ctx: CallContext, downstream: RequestOptions) => Promise<T>,
  ): Promise<ApiResponse<T>> {
    const requestId = `req-${crypto.randomUUID()}`;
    const upstream = options?.upstream;
    let correlationId =
      upstream?.correlationId ?? options?.correlationId ?? `cor-${crypto.randomUUID()}`;
    try {
      let ctx: CallContext;
      if (upstream) {
        // Only contexts this runtime created are trusted; a caller cannot invent one.
        if (!this.issued.has(upstream))
          throw new ApiError(
            "ACCESS_DENIED",
            "The request context was not issued by the platform.",
          );
        ctx = upstream;
      } else {
        const state = await this.state();
        ctx = Object.freeze({
          tenantId: state.tenantId,
          userId: state.userId,
          now: state.now,
          epoch: state.epoch,
          correlationId,
        });
        this.issued.add(ctx);
        if (state.latencyMs > 0) await wait(state.latencyMs);
        this.assertCurrent(ctx, await this.state());
      }
      correlationId = ctx.correlationId;
      const data = await handler(ctx, { upstream: ctx });
      this.assertCurrent(ctx, await this.state());
      return { requestId, correlationId, status: 200, data };
    } catch (cause) {
      const error =
        cause instanceof ApiError
          ? cause
          : new ApiError(
              "INTERNAL_ERROR",
              cause instanceof Error ? cause.message : "Unexpected simulation failure.",
            );
      error.requestId ||= requestId;
      error.correlationId ||= correlationId;
      throw error;
    }
  }

  /** Controlled read-only delegation, never accepted from UI-supplied upstream handles. */
  async demonstration(
    actor: CallContext,
    tenantId: string,
    persona: BusinessPersona,
    now: string,
    condition: PlaygroundCondition,
  ): Promise<RequestOptions> {
    if (!this.issued.has(actor)) throw new ApiError("ACCESS_DENIED", "Unknown execution context.");
    const organisationIds = await this.read(
      actor,
      ["users", "sourceInstances", "accountAssignments"],
      (tx) => {
        if (tx.get("users", actor.userId)?.role !== "INTERNAL_DEVELOPER" || actor.demonstration)
          throw new ApiError(
            "ACCESS_DENIED",
            "Only the internal developer can operate controlled demonstrations.",
          );
        if (!DEMO_TENANTS.includes(tenantId) || !tx.get("users", businessUserId(persona)))
          throw new ApiError("ACCESS_DENIED", "Unknown synthetic demonstration context.");
        return persona === "SALES_MANAGER"
          ? tx
              .all("accountAssignments")
              .filter((a) => a.tenantId === tenantId && a.userId === businessUserId(persona))
              .flatMap((a) => a.organisationIds)
          : null;
      },
    );
    const ctx: CallContext = Object.freeze({
      tenantId,
      userId: businessUserId(persona),
      now,
      epoch: actor.epoch,
      correlationId: actor.correlationId,
      demonstration: Object.freeze({ condition, organisationIds }),
    });
    this.issued.add(ctx);
    return { upstream: ctx };
  }

  /** Workforce scope is issued from Access Control grants, never from caller-supplied IDs. */
  async workforceDemonstration(
    actor: CallContext,
    tenantId: string,
    persona: WorkforcePersona,
    now: string,
    condition: WorkforceCondition,
  ): Promise<RequestOptions> {
    if (!this.issued.has(actor)) throw new ApiError("ACCESS_DENIED", "Unknown execution context.");
    const workforce = await this.read(actor, ["users", "workforceGrants"], (tx) => {
      if (
        actor.demonstration ||
        tx.get("users", actor.userId)?.role !== "INTERNAL_DEVELOPER" ||
        !DEMO_TENANTS.includes(tenantId)
      )
        throw new ApiError(
          "ACCESS_DENIED",
          "Only the internal developer can operate controlled demonstrations.",
        );
      const userId = workforceUserId(persona);
      if (!tx.get("users", userId))
        throw new ApiError("ACCESS_DENIED", "Unknown synthetic persona.");
      const grant = tx
        .all("workforceGrants")
        .find(
          (g) =>
            g.tenantId === tenantId &&
            g.userId === userId &&
            within(now, g.validFrom, g.validUntil),
        );
      // null means organisation-wide; a missing grant means nothing. Copies never alias storage.
      const copy = (ids: string[] | null | undefined) =>
        ids === null ? null : Object.freeze([...(ids ?? [])]);
      return {
        memberIds: copy(grant?.memberIds),
        externalKeys: copy(grant?.externalKeys),
        managerId: grant?.managerId ?? null,
      };
    });
    const ctx: CallContext = Object.freeze({
      tenantId,
      userId: workforceUserId(persona),
      now,
      epoch: actor.epoch,
      correlationId: actor.correlationId,
      demonstration: Object.freeze({
        condition,
        organisationIds: Object.freeze([]),
        workforce: Object.freeze(workforce),
      }),
    });
    this.issued.add(ctx);
    return { upstream: ctx };
  }

  state(): Promise<SimulationState> {
    return this.driver.read(["simulation"], readState);
  }

  /** Reads tenant data, refusing if the tenant or persona changed since the request began. */
  read<T>(ctx: CallContext, stores: StoreName[], fn: (tx: ReadTx) => T): Promise<T> {
    return this.driver.read(["simulation", ...stores], (tx) => {
      this.assertCurrent(ctx, readState(tx));
      return fn(tx);
    });
  }

  /** Atomic commit: domain change and audit event succeed or fail together (BR-18). */
  commit<T>(ctx: CallContext, stores: StoreName[], fn: (tx: WriteTx) => T): Promise<T> {
    return this.driver.mutate(["simulation", ...stores], (tx) => {
      this.assertCurrent(ctx, readState(tx));
      if (ctx.demonstration)
        throw new ApiError("ACCESS_DENIED", "Controlled business demonstrations are read-only.");
      return fn(tx);
    });
  }

  async assertAvailable(
    target:
      | OutageTarget
      | "TALLY"
      | "SHOPTALK"
      | "DEALS"
      | "ENTITY_REGISTRY"
      | "ATTENDANCE_LEAVE"
      | "LEAVE"
      | "TASKS_CALENDAR",
    ctx?: CallContext,
  ): Promise<void> {
    const state = await this.state();
    const globalDown =
      target === "ACCESS_CONTROL" || target === "ESSL" || target === "TEAM_MANAGEMENT"
        ? state.outages[target]
        : false;
    if (
      !globalDown &&
      ctx?.demonstration?.condition !== target &&
      !(
        ctx?.demonstration?.condition === "NATIVE_ONLY" &&
        ["ESSL", "ENTITY_REGISTRY"].includes(target)
      )
    )
      return;
    if (target === "ACCESS_CONTROL")
      throw new ApiError(
        "ACCESS_CONTROL_UNAVAILABLE",
        "Access Control is unavailable. Protected operations are blocked until it recovers.",
      );
    const name =
      target === "ESSL"
        ? "eSSL Attendance"
        : target === "TEAM_MANAGEMENT"
          ? "Aurumi Team Management"
          : target.replaceAll("_", " ");
    throw new ApiError("SOURCE_UNAVAILABLE", `${name} is not responding.`);
  }

  private assertCurrent(ctx: CallContext, state: SimulationState): void {
    if (ctx.epoch !== state.epoch)
      throw new ApiError(
        "CONTEXT_CHANGED",
        "The tenant or user changed while this request was in progress, so it was discarded.",
      );
  }
}
