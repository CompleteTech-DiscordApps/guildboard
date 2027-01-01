export type FixtureStreamTerminal = "flush" | "abort" | "error";
export type FixtureStreamOutcome =
  | "completed"
  | "aborted"
  | "errored"
  | "callback-error"
  | "decoder-error";

export interface FixtureStreamLimits {
  readonly maxInputBytes?: number;
  readonly maxChunks?: number;
  readonly maxSplits?: number;
  readonly maxRuns?: number;
}

export interface FixtureStreamSchedule {
  /** Byte offsets between 0 and the input length, in increasing order. */
  readonly cuts: readonly number[];
  /** Empty byte chunks inserted before each scheduled non-empty chunk. */
  readonly emptyChunks: number;
}

export interface FixtureStreamDecodingOptions {
  readonly cuts?: readonly number[];
  readonly emptyChunks?: number;
  readonly terminal?: FixtureStreamTerminal;
  readonly decoderOptions?: { readonly fatal?: boolean; readonly ignoreBOM?: boolean };
  readonly limits?: FixtureStreamLimits;
}

export interface FixtureStreamObservation {
  readonly bytesConsumed: number;
  readonly chunksFed: number;
  readonly textChunks: number;
  readonly outcome: FixtureStreamOutcome;
  readonly terminal: FixtureStreamTerminal;
}

export interface FixtureStreamScheduleOptions {
  readonly maxSplits?: number;
  readonly maxRuns?: number;
  readonly maxChunks?: number;
  readonly emptyChunks?: number;
}

/** Create whole-buffer and every single-byte-boundary split schedule. */
export declare function fixtureStreamSchedules(
  byteLength: number,
  options?: FixtureStreamScheduleOptions,
): readonly FixtureStreamSchedule[];

/** Feed a copied byte input through a streaming UTF-8 decoder and consumer. */
export declare function runFixtureStreamDecoding(
  input: ArrayBuffer | ArrayBufferView,
  consume: (text: string, context: Readonly<{ sequence: number }>) => unknown | Promise<unknown>,
  options?: FixtureStreamDecodingOptions,
): Promise<Readonly<FixtureStreamObservation>>;

export declare const fixtureStreamDecodingLimits: Readonly<{
  maxInputBytes: number;
  maxChunks: number;
  maxSplits: number;
  maxRuns: number;
}>;
