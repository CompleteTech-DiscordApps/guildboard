export interface FixtureRequestBodyStreamOptions {
  /** Positive queue budget in bytes, also applied to a direct handoff. Default and maximum 1 MiB. */
  readonly maxQueuedBytes?: number;
  /** Positive queue length including empty chunks. Default and maximum 64. */
  readonly maxQueuedChunks?: number;
}

export interface FixtureRequestBodyStreamObservation {
  /** Accepted pulls, including a pending read and the first EOF or error, excluding overlaps. */
  readonly reads: number;
  /** Chunks and bytes handed to the consumer, excluding any discarded tail. */
  readonly chunks: number;
  readonly bytes: number;
  readonly queuedBytes: number;
  readonly pending: 0 | 1;
  readonly cleanups: 0 | 1;
  readonly terminal: "end" | "failure" | "cancel" | "return" | undefined;
}

export interface FixtureRequestBody extends AsyncIterableIterator<Uint8Array, undefined, void> {
  [Symbol.asyncIterator](): FixtureRequestBody;
  /** Wait for data or a terminal signal. A second outstanding pull rejects with TypeError. */
  next(): Promise<IteratorResult<Uint8Array, undefined>>;
  /** Discard the unread tail and finish any waiting pull. Also called by a for-await break. */
  return(): Promise<IteratorReturnResult<undefined>>;
}

export interface FixtureRequestBodyStream {
  /** All consumers share the same one-shot iterator. */
  readonly body: FixtureRequestBody;
  /** Copy the visible bytes. Returns false after producer shutdown and throws on overflow. */
  enqueue(chunk: Uint8Array): boolean;
  /** Seal the producer and drain already queued chunks before EOF. */
  end(): boolean;
  /** Discard queued bytes and reject the pending or next pull once with a fixed error. */
  fail(): boolean;
  /** Interrupt even a draining body. The pending or next pull rejects once with AbortError. */
  cancel(): boolean;
  observe(): Readonly<FixtureRequestBodyStreamObservation>;
}

/** Offline only. Each body accepts at most 4,096 chunks across all reads. */
export declare function createFixtureRequestBodyStream(
  options?: FixtureRequestBodyStreamOptions,
): FixtureRequestBodyStream;
