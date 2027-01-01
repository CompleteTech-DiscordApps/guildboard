export interface FixtureSqlTransactionHooksOptions {
  readonly beforeDispatch?: () => void | Promise<void>;
}

export interface FixtureSqlTransactionOutcome {
  readonly outcome: "unknown" | "rolled_back" | "committed" | "disposed";
  readonly callbacksPending?: number;
  readonly suppressed?: number;
  readonly dispatched?: number;
}

export declare class FixtureSqlCallbackError extends AggregateError {
  readonly callbackIndexes: readonly number[];
}

export interface FixtureSqlTransactionHooks {
  readonly state:
    | "registering"
    | "unknown"
    | "commit_confirmed"
    | "dispatching"
    | "committed"
    | "rolled_back"
    | "disposed";
  register(callback: () => void | Promise<void>): void;
  markOutcomeUnknown(): Readonly<FixtureSqlTransactionOutcome>;
  confirmRollback(): Readonly<FixtureSqlTransactionOutcome>;
  confirmCommit(): Promise<Readonly<FixtureSqlTransactionOutcome>>;
  dispose(): void;
}

export declare function createFixtureSqlTransactionHooks(
  options?: FixtureSqlTransactionHooksOptions,
): Readonly<FixtureSqlTransactionHooks>;
