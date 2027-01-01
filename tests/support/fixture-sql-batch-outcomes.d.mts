export interface FixtureSqlPreparedStatement {
  readonly label: string;
  readonly kind: "prepared";
  readonly sql: string;
  readonly params?: readonly unknown[];
}

export interface FixtureSqlStaticStatement {
  readonly label: string;
  readonly kind: "static";
  readonly sql: string;
}

export type FixtureSqlStatement = FixtureSqlPreparedStatement | FixtureSqlStaticStatement;
export type FixtureSqlRollbackOutcome = "observed" | "lost" | "failed";

export interface FixtureSqlBatchOutcomesOptions {
  readonly statements: readonly FixtureSqlStatement[];
  readonly prepared?: readonly {
    readonly sql: string;
    readonly params?: readonly unknown[];
    readonly result?: unknown;
    readonly error?: Error;
  }[];
  readonly static?: readonly {
    readonly sql: string;
    readonly result?: unknown;
    readonly error?: Error;
  }[];
  readonly rollback?: FixtureSqlRollbackOutcome;
}

export interface FixtureSqlBatchOutcomes {
  readonly attempted: readonly string[];
  readonly observed: readonly string[];
  readonly failedAt: string | undefined;
  /** Undefined on success; false means rollback was attempted but its result was lost. */
  readonly rollbackObserved: boolean | undefined;
  readonly rollbackFailed: boolean;
}

export declare function runFixtureSqlBatchOutcomes(
  options: FixtureSqlBatchOutcomesOptions,
): Promise<Readonly<FixtureSqlBatchOutcomes>>;
