import { keyPathOf, STORE_NAMES, type StoreName } from "./schema";
import {
  SnapshotTx,
  type ReadTx,
  type Snapshot,
  type StorageDriver,
  type WriteTx,
} from "./transaction";

/** Bump only when object stores are added; record-shape changes belong in migrations.ts. */
const STRUCTURE_VERSION = 2;

export class IndexedDbDriver implements StorageDriver {
  readonly kind = "IndexedDB";
  private constructor(private readonly db: IDBDatabase) {}

  static open(name: string, factory: IDBFactory): Promise<IndexedDbDriver> {
    return new Promise((resolve, reject) => {
      const request = factory.open(name, STRUCTURE_VERSION);
      request.onupgradeneeded = () => {
        for (const store of STORE_NAMES)
          if (!request.result.objectStoreNames.contains(store))
            request.result.createObjectStore(store, { keyPath: keyPathOf(store) });
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(new IndexedDbDriver(request.result));
      };
      request.onerror = () => reject(request.error ?? new Error("IndexedDB could not be opened."));
    });
  }

  close(): void {
    this.db.close();
  }

  read<T>(stores: StoreName[], fn: (tx: ReadTx) => T): Promise<T> {
    return this.run(stores, "readonly", fn);
  }
  mutate<T>(stores: StoreName[], fn: (tx: WriteTx) => T): Promise<T> {
    return this.run(stores, "readwrite", fn);
  }

  private run<T>(
    stores: StoreName[],
    mode: IDBTransactionMode,
    fn: (tx: WriteTx) => T,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const transaction = this.db.transaction(stores, mode);
      const snapshot: Snapshot = new Map();
      let outcome: { value: T } | undefined;
      let failure: unknown;
      const execute = () => {
        try {
          const tx = new SnapshotTx(snapshot);
          outcome = { value: fn(tx) };
          for (const { store, op, record } of tx.writes) {
            const target = transaction.objectStore(store);
            if (op === "clear") target.clear();
            else target[op](record);
          }
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      };
      for (const store of stores) {
        const request = transaction.objectStore(store).getAll();
        request.onsuccess = () => {
          snapshot.set(store, request.result);
          if (snapshot.size === stores.length) execute();
        };
      }
      transaction.oncomplete = () =>
        outcome ? resolve(outcome.value) : reject(new Error("Transaction ended early."));
      transaction.onabort = () =>
        reject(failure ?? transaction.error ?? new Error("The transaction was aborted."));
    });
  }
}
