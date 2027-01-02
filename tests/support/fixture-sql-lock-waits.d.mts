export interface SqlLockWaitFixtureOptions {
  readonly maxOwners?: number;
  readonly maxResources?: number;
  readonly maxQueued?: number;
}

export interface SqlLockLease {
  readonly owner: string;
  readonly resource: string;
  readonly token: number;
}

export interface SqlLockAcquisition {
  readonly owner: string;
  readonly resource: string;
  readonly promise: Promise<SqlLockLease>;
  /** Cancels a pending acquisition; returns false after it has settled. */
  cancel(): boolean;
}

export interface SqlLockWaitEdge {
  readonly waiter: string;
  readonly owner: string;
  readonly resource: string;
}

export interface SqlLockSnapshot {
  readonly owners: readonly string[];
  readonly locks: readonly {
    readonly resource: string;
    readonly owner: string | undefined;
    readonly queued: readonly string[];
  }[];
  readonly waitGraph: readonly SqlLockWaitEdge[];
  /** Each owner cycle repeats its first owner as the final entry. */
  /** At most one deterministic owner cycle is returned per snapshot. */
  readonly cycles: readonly (readonly string[])[];
}

export interface SqlLockWaitFixture {
  acquire(owner: string, resource: string): SqlLockAcquisition;
  /** Returns false for a stale, foreign or already released lease. */
  release(lease: SqlLockLease): boolean;
  /** Cancels that owner's pending requests and releases every held resource. */
  rollback(owner: string): number;
  /** Returns detached, frozen copies of current ownership and wait state. */
  snapshot(): SqlLockSnapshot;
  /** Rejects pending promises and releases all locks. */
  close(): boolean;
}

export declare function createSqlLockWaitFixture(
  options?: SqlLockWaitFixtureOptions,
): SqlLockWaitFixture;
