import type { TestClock } from "./clock.mjs";

export interface FixtureNetworkUploadProgressOptions {
  readonly clock: TestClock;
  readonly payloadBytes: number;
  /** Positive byte increments whose sum must equal payloadBytes. */
  readonly increments: readonly number[];
  readonly totalVisible?: boolean;
  readonly incrementDelayMs?: number;
  readonly responseDelayMs?: number;
  readonly rejectResponse?: boolean;
}

export interface FixtureNetworkUploadProgressEvent {
  readonly type: "progress" | "response";
  readonly loaded?: number;
  readonly total?: number;
  readonly outcome?: "resolved" | "rejected" | "cancelled";
  readonly status?: number;
}

export interface FixtureNetworkUploadProgressObservation {
  readonly payloadBytes: number;
  readonly sentBytes: number;
  readonly progressCount: number;
  readonly totalVisible: boolean;
  readonly responseSettlements: number;
  readonly terminal: "response-resolved" | "response-rejected" | "cancelled" | undefined;
  readonly pendingTimers: number;
}

export interface FixtureNetworkUploadProgress {
  readonly response: Promise<Readonly<{ status: 200 }>>;
  readonly events: readonly Readonly<FixtureNetworkUploadProgressEvent>[];
  /** Resolve this transfer as cancelled. Returns false after any terminal signal. */
  cancel(): boolean;
  /** Deliver a transport callback; late callbacks after settlement are ignored. */
  notifyProgress(loaded: number): boolean;
  observe(): Readonly<FixtureNetworkUploadProgressObservation>;
}

export declare function createFixtureNetworkUploadProgress(
  options: FixtureNetworkUploadProgressOptions,
): FixtureNetworkUploadProgress;
