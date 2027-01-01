export type FixtureResponseLengthOutcome =
  | "matched"
  | "short"
  | "overrun"
  | "missing-length"
  | "cancelled"
  | "interrupted"
  | "over-budget";

export interface FixtureResponseLengthOptions {
  /** Optional synthetic declaration; this is not read from a real HTTP header. */
  readonly declaredLength?: number;
  /** Maximum number of bytes consumed before the observer stops and cancels. */
  readonly maxBytes: number;
  /** Explicitly cancel consumption when this signal aborts. */
  readonly signal?: AbortSignal;
}

export interface FixtureResponseLengthResult {
  readonly bytes: number;
  readonly outcome: FixtureResponseLengthOutcome;
}

/** Consume a scripted response body and return only the delivered byte count and classification. */
export declare function observeFixtureResponseLength(
  response: Response,
  options: FixtureResponseLengthOptions,
): Promise<Readonly<FixtureResponseLengthResult>>;
