export interface FixtureFileSlice {
  readonly byteLength: number;
  slice(start?: number, end?: number): FixtureFileSlice;
  read(options?: { readonly signal?: AbortSignal }): Promise<Uint8Array>;
}

export interface FixtureFileReadGate {
  /** Resolves when the scripted read starts waiting. */
  readonly started: Promise<void>;
  /** Allows the scripted read to continue. */
  release(): void;
}

export interface FixtureFileSliceReader {
  readonly byteLength: number;
  slice(start?: number, end?: number): FixtureFileSlice;
  /** Total bytes in successful read results, including repeated and overlapping reads. */
  readonly bytesReturned: number;
  /** Makes one 1-based read ordinal reject with the supplied error. */
  failRead(ordinal: number, error: unknown): void;
  /** Holds one 1-based read ordinal until its gate is released. */
  deferRead(ordinal: number): FixtureFileReadGate;
}

/** Copies supplied bytes and creates deterministic nested in-memory slices. */
export declare function createFixtureFileSliceReader(input: Uint8Array): FixtureFileSliceReader;
