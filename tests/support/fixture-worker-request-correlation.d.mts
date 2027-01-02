import type { TestClock, TestTimerHandle } from "./clock.mjs";

export interface FixtureWorkerRequest<T = unknown> {
  readonly incarnation: number;
  readonly requestId: number;
  readonly payload: T;
  reply(value: unknown, delayMs?: number): TestTimerHandle | undefined;
  fail(error: unknown, delayMs?: number): TestTimerHandle | undefined;
}

export interface FixtureWorkerRequestHarnessOptions {
  readonly clock: TestClock;
  readonly maxOutstanding?: number;
  readonly maxQueueSize?: number;
  readonly snapshotLimit?: number;
  readonly timeoutMs?: number;
}

export interface FixtureWorkerRequestSnapshot {
  readonly incarnation: number;
  readonly outstandingCount: number;
  readonly capacity: number;
  readonly requestIds: readonly number[];
}

export interface FixtureWorkerRequestHarness {
  request<T = unknown>(payload: T, options?: { readonly timeoutMs?: number }): Promise<unknown>;
  setHandler(handler: ((request: FixtureWorkerRequest) => void) | null): void;
  deliverRequest(): boolean;
  deliverReply(message: { readonly incarnation: number; readonly requestId: number; readonly ok?: boolean; readonly value?: unknown; readonly delay?: number }): boolean;
  replaceWorker(handler?: ((request: FixtureWorkerRequest) => void) | null): number;
  snapshot(): FixtureWorkerRequestSnapshot;
  dispose(): boolean;
}

export declare function createFixtureWorkerRequestHarness(
  options: FixtureWorkerRequestHarnessOptions,
): FixtureWorkerRequestHarness;
