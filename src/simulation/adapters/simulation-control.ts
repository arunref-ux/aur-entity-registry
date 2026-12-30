import { ApiError } from "@/contracts/api";
import type { SimulationControlService, SimulationSnapshot } from "@/contracts/services";
import { ROLE_PERMISSIONS } from "@/domain/access";
import { toMillis } from "@/domain/time";
import type { SimulationRuntime } from "../runtime";
import { writeDataset } from "../storage/migrations";
import { STORE_NAMES, type Dataset, type StoreName } from "../storage/schema";
import type { ReadTx, WriteTx } from "../storage/transaction";

const STORES: StoreName[] = ["simulation", "tenants", "users"];

/**
 * Development facility, deliberately outside the application services. It does not consult the
 * simulated Access Control service, otherwise simulating its outage could not be undone.
 */
export function createSimulationControl(
  runtime: SimulationRuntime,
  createDataset: () => Dataset,
  schemaVersion: number,
): SimulationControlService {
  const { driver } = runtime;
  const state = (tx: ReadTx) => {
    const found = tx.get("simulation", "simulation");
    if (!found) throw new ApiError("INTERNAL_ERROR", "The simulation is not initialised.");
    return found;
  };
  const snapshot = (tx: ReadTx): SimulationSnapshot => ({
    state: state(tx),
    tenants: tx.all("tenants"),
    users: tx.all("users"),
    storage: driver.kind,
    schemaVersion,
  });
  const assertDeveloper = (tx: ReadTx) => {
    const user = tx.get("users", state(tx).userId);
    if (!user || !ROLE_PERMISSIONS[user.role].includes("simulation.configure"))
      throw new ApiError(
        "ACCESS_DENIED",
        "Only an internal persona can change simulation settings.",
      );
  };
  const change = (fn: (tx: WriteTx) => void, stores = STORES) =>
    driver.mutate(stores, (tx) => {
      fn(tx);
      return snapshot(tx);
    });

  return {
    getSnapshot: () => driver.read(STORES, snapshot),
    switchContext: ({ tenantId, userId }) =>
      change((tx) => {
        const current = state(tx);
        const next = {
          ...current,
          tenantId: tenantId ?? current.tenantId,
          userId: userId ?? current.userId,
          epoch: current.epoch + 1,
        };
        if (!tx.get("tenants", next.tenantId) || !tx.get("users", next.userId))
          throw new ApiError("NOT_FOUND", "Unknown simulated tenant or user.");
        tx.put("simulation", next);
      }),
    updateSettings: (patch) =>
      change((tx) => {
        assertDeveloper(tx);
        if (patch.now !== undefined) {
          try {
            toMillis(patch.now);
          } catch {
            throw new ApiError("VALIDATION_FAILED", "Enter a valid simulation date and time.");
          }
        }
        if (
          patch.latencyMs !== undefined &&
          !(Number.isFinite(patch.latencyMs) && patch.latencyMs >= 0 && patch.latencyMs <= 10_000)
        )
          throw new ApiError("VALIDATION_FAILED", "Latency must be between 0 and 10,000 ms.");
        if (patch.docStudioUrl && !/^https?:\/\/[^\s/]+/i.test(patch.docStudioUrl))
          throw new ApiError(
            "VALIDATION_FAILED",
            "The Doc Studio link must start with http:// or https://.",
          );
        const current = state(tx);
        tx.put("simulation", { ...current, ...patch, epoch: current.epoch + 1 });
      }),
    restoreServices: () =>
      change((tx) => {
        const current = state(tx);
        tx.put("simulation", {
          ...current,
          epoch: current.epoch + 1,
          outages: { ESSL: false, TEAM_MANAGEMENT: false, ACCESS_CONTROL: false },
        });
      }),
    resetDemoData: () =>
      change((tx) => {
        assertDeveloper(tx);
        const { tenantId, userId, epoch } = state(tx);
        writeDataset(tx, createDataset(), schemaVersion);
        // The tester keeps their tenant and persona; every record and setting is restored.
        tx.put("simulation", { ...state(tx), tenantId, userId, epoch: epoch + 1 });
      }, STORE_NAMES),
  };
}
