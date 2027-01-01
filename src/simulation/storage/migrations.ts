import { appendWorkforceDemo } from "../seed/workforce";
import { appendFinancialDemo } from "../seed/financial";
import type { Dataset, StoreName } from "./schema";
import { STORE_NAMES } from "./schema";
import type { StorageDriver, WriteTx } from "./transaction";

export interface Migration {
  /** Version the data has after this step. Versions are consecutive from 2. */
  to: number;
  description: string;
  migrate(tx: WriteTx): void;
}

/** Append a step whenever a stored record shape changes. Never edit a released step. */
export const MIGRATIONS: Migration[] = [
  {
    to: 2,
    description:
      "Phase 1.1 evidence snapshots on new decisions; preserve existing records and append-only history.",
    migrate: () => {},
  },
  {
    to: 3,
    description:
      "Phase 2A additive Tally, native financial demonstration and controlled business personas; preserve existing decisions.",
    migrate: appendFinancialDemo,
  },
  {
    to: 4,
    description:
      "Phase 2B additive workforce application records and scoped personas; preserve saved identities and decisions.",
    migrate: appendWorkforceDemo,
  },
];

export const schemaVersionOf = (migrations: Migration[]): number => migrations.at(-1)?.to ?? 1;

export function writeDataset(tx: WriteTx, dataset: Dataset, version: number): void {
  for (const store of STORE_NAMES) tx.clear(store);
  for (const [store, records] of Object.entries(dataset) as [StoreName, never[]][])
    for (const record of records) tx.add(store, record);
  tx.add("meta", { id: "schema", version, seededAt: new Date().toISOString() });
}

/** Seeds an empty store, migrates an older one, and refuses (without resetting) a newer one. */
export async function initialiseStorage(
  driver: StorageDriver,
  createDataset: () => Dataset,
  migrations: Migration[] = MIGRATIONS,
): Promise<number> {
  const target = schemaVersionOf(migrations);
  await driver.mutate(STORE_NAMES, (tx) => {
    const meta = tx.get("meta", "schema");
    if (!meta) {
      writeDataset(tx, createDataset(), target);
      return;
    }
    if (meta.version > target)
      throw new Error(
        `Saved data uses schema v${meta.version}, but this build supports v${target}. Your data has not been changed. Open a newer build to continue.`,
      );
    const pending = migrations.filter((m) => m.to > meta.version);
    if (pending.length === 0) return;
    for (const step of pending) step.migrate(tx);
    tx.put("meta", { ...meta, version: target });
  });
  return target;
}
