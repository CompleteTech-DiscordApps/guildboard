import type { ReconnectClock } from "../../apps/activity/src/reconnect.ts";
import type { TestClock, TestTimerHandle } from "./clock.mjs";

/** A page-local timeout port for ActivityReconnect in deterministic tests. */
export interface PageFreeze extends ReconnectClock {
  readonly state: "active" | "suspended" | "discarded";
  /** Includes timers awaiting delivery after expiry. */
  pendingCount(): number;
  setTimeout(callback: () => void, milliseconds?: number): TestTimerHandle;
  clearTimeout(handle: unknown): void;
  suspend(): void;
  /** Synchronously deliver overdue callbacks at the current clock time. */
  resume(): void;
  /** Permanently cancel page timers. SDK cancellation belongs to the caller. */
  discard(): void;
}

export declare function createPageFreeze(clock: TestClock): PageFreeze;
