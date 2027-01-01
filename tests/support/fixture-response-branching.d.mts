export interface FixtureResponseReadResult {
  readonly value: Uint8Array | undefined;
  readonly done: boolean;
}

export interface FixtureResponseReader {
  read(): Promise<FixtureResponseReadResult>;
  cancel(reason?: unknown): Promise<void>;
}

export interface FixtureResponseBranches {
  readonly preview: FixtureResponseReader;
  readonly consumer: FixtureResponseReader;
}

export interface FixtureResponseBranchingObservation {
  readonly sourceState: "open" | "closed" | "errored" | "disposed";
  readonly sourceDisposed: boolean;
  readonly retainedBytes: number;
  readonly bufferLimitBytes: number;
  readonly queueSizes: Readonly<{ preview: number; consumer: number }>;
}

export interface FixtureResponseBranching {
  branch(): FixtureResponseBranches;
  enqueue(bytes: Uint8Array): void;
  close(): void;
  error(reason: Error): void;
  dispose(): void;
  observe(): FixtureResponseBranchingObservation;
}

export declare class FixtureBufferLimitError extends Error {
  readonly name: "FixtureBufferLimitError";
  constructor(limit: number);
}

export declare function createFixtureResponseBranching(options?: {
  readonly bufferLimitBytes?: number;
}): FixtureResponseBranching;
