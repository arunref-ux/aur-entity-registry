import { keyPathOf, type StoreName, type StoreRecords } from "./schema";

export interface ReadTx {
  all<S extends StoreName>(store: S): StoreRecords[S][];
  get<S extends StoreName>(store: S, key: string): StoreRecords[S] | undefined;
}
export interface WriteTx extends ReadTx {
  put<S extends StoreName>(store: S, record: StoreRecords[S]): void;
  /** Fails when the key exists. The only way to write mapping history. */
  add<S extends StoreName>(store: S, record: StoreRecords[S]): void;
  clear(store: StoreName): void;
}
export type Write = { store: StoreName; op: "put" | "add" | "clear"; record?: unknown };

export type Snapshot = Map<StoreName, unknown[]>;

/** Synchronous view over a consistent snapshot. Drivers persist `writes` atomically or not at all. */
export class SnapshotTx implements WriteTx {
  readonly writes: Write[] = [];
  constructor(private readonly snapshot: Snapshot) {}

  all<S extends StoreName>(store: S): StoreRecords[S][] {
    const rows = this.snapshot.get(store);
    if (!rows) throw new Error(`Store "${store}" is not part of this transaction.`);
    return rows as StoreRecords[S][];
  }
  get<S extends StoreName>(store: S, key: string): StoreRecords[S] | undefined {
    return this.all(store).find((r) => keyOf(store, r) === key);
  }
  put<S extends StoreName>(store: S, record: StoreRecords[S]): void {
    if (store === "mappingEvents") throw new Error("Mapping history is append-only.");
    const rows = this.all(store);
    const index = rows.findIndex((r) => keyOf(store, r) === keyOf(store, record));
    if (index < 0) rows.push(record);
    else rows[index] = record;
    this.writes.push({ store, op: "put", record });
  }
  add<S extends StoreName>(store: S, record: StoreRecords[S]): void {
    if (this.get(store, keyOf(store, record))) throw new Error(`Duplicate key in "${store}".`);
    this.all(store).push(record);
    this.writes.push({ store, op: "add", record });
  }
  clear(store: StoreName): void {
    this.all(store).length = 0;
    this.writes.push({ store, op: "clear" });
  }
}

export function keyOf(store: StoreName, record: unknown): string {
  const value = (record as Record<string, unknown>)[keyPathOf(store)];
  if (typeof value !== "string") throw new Error(`Record in "${store}" has no key.`);
  return value;
}

export interface StorageDriver {
  readonly kind: string;
  read<T>(stores: StoreName[], fn: (tx: ReadTx) => T): Promise<T>;
  /** Runs `fn` against a consistent snapshot; a throw leaves storage untouched. */
  mutate<T>(stores: StoreName[], fn: (tx: WriteTx) => T): Promise<T>;
}
