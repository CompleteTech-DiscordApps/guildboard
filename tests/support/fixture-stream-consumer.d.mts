export interface FixtureStreamConsumerOptions {
  /** One-based write number that rejects with a fixed fixture error. */
  readonly failAtWrite?: number;
}

export interface FixtureStreamConsumerObservation {
  readonly writes: number;
  readonly bytes: number;
  readonly pending: 0 | 1;
  readonly closes: number;
  readonly aborts: number;
  readonly failures: number;
  readonly terminal: "close" | "abort" | "failure" | undefined;
}

export interface FixtureStreamConsumer {
  readonly stream: WritableStream<Uint8Array>;
  /** Resolve the current write and return whether a write was waiting. */
  releasePendingWrite(): boolean;
  /** Return bounded counters only; response bytes are never retained. */
  observe(): Readonly<FixtureStreamConsumerObservation>;
}

export declare function createFixtureStreamConsumer(
  options?: FixtureStreamConsumerOptions,
): FixtureStreamConsumer;
