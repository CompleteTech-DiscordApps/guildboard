export interface FixtureStorageSnapshot {
  readonly version: number;
  readonly capacityBytes: number;
  readonly totalBytes: number;
  get(key: string): Uint8Array | undefined;
  has(key: string): boolean;
  keys(): IterableIterator<string>;
  entries(): Array<[string, Uint8Array]>;
}

export interface FixtureStorageTransaction {
  /** Writes and removals throw during commit or after finalization. */
  set(key: string, value: Uint8Array): this;
  delete(key: string): this;
  /**
   * Returns false when stale, over capacity, already committing or finalized.
   * The synchronous beforePublish hook can abort this transaction to cancel publication.
   */
  commit(options?: { beforePublish?: () => void }): boolean;
  /** Abandons the staged changes; returns false after any prior finalization. */
  abort(): boolean;
}

export interface FixtureStorageTransactions {
  readonly capacityBytes: number;
  readonly totalBytes: number;
  begin(): FixtureStorageTransaction;
  snapshot(): FixtureStorageSnapshot;
}

export function createFixtureStorageTransactions(options: {
  capacityBytes: number;
  initialEntries?: Iterable<readonly [string, Uint8Array]>;
}): FixtureStorageTransactions;
