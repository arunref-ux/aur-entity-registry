import { STORE_NAMES, type StoreName } from "./schema";
import {
  SnapshotTx,
  type ReadTx,
  type Snapshot,
  type StorageDriver,
  type WriteTx,
} from "./transaction";

/** Fallback used only when IndexedDB is unavailable. One key, so every write is atomic. */
export class LocalStorageDriver implements StorageDriver {
  readonly kind = "localStorage (IndexedDB unavailable)";
  constructor(
    private readonly key: string,
    private readonly storage: Storage,
  ) {}

  private load(): Snapshot {
    const raw = this.storage.getItem(this.key);
    const saved: Partial<Record<StoreName, unknown[]>> = raw ? JSON.parse(raw) : {};
    return new Map(STORE_NAMES.map((name) => [name, saved[name] ?? []]));
  }
  async read<T>(_stores: StoreName[], fn: (tx: ReadTx) => T): Promise<T> {
    return fn(new SnapshotTx(this.load()));
  }
  async mutate<T>(_stores: StoreName[], fn: (tx: WriteTx) => T): Promise<T> {
    const snapshot = this.load();
    const result = fn(new SnapshotTx(snapshot));
    this.storage.setItem(this.key, JSON.stringify(Object.fromEntries(snapshot)));
    return structuredClone(result);
  }
}
