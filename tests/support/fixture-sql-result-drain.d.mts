export interface FixtureSqlResultDrainOptions {
  /**
   * Ordered result sets with frozen rows. Each connection snapshots primitives,
   * Buffer and Uint8Array bytes, and nested arrays and plain objects with data
   * properties. Unsupported cells and accessors throw TypeError at construction.
   */
  readonly resultSets: readonly (readonly (readonly unknown[])[])[];
  /** One-based transition attempt that fails before entering the next result set. */
  readonly failAdvanceAt?: number;
}

export interface FixtureSqlResultDrainObservation {
  readonly resultIndex: number;
  readonly rowIndex: number;
  readonly resultSetCount: number;
  readonly currentSetExhausted: boolean;
  readonly hasUnreadResults: boolean;
  readonly returned: boolean;
  readonly discarded: boolean;
  readonly failed: boolean;
}

export interface FixtureSqlResultDrain {
  /** Read the next row, or return undefined when this result set is exhausted. */
  readRow(): readonly unknown[] | undefined;
  /** Advance only after row exhaustion; false means the final set is exhausted. */
  nextResult(): boolean;
  /** Mark returned and report whether this connection can safely be reused. */
  returnForReuse(): Readonly<{ reusable: boolean; hasUnreadResults: boolean }>;
  /** Discard this connection. Repeated discard is harmless and returns false. */
  discard(): boolean;
  observe(): Readonly<FixtureSqlResultDrainObservation>;
}

export declare function createFixtureSqlResultDrain(
  options: FixtureSqlResultDrainOptions,
): FixtureSqlResultDrain;
