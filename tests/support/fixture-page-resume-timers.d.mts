import type { TestClock, TestTimerHandle } from "./clock.mjs";

export interface TimerDelivery {
  readonly dueTime: number;
  readonly deliveredAt: number;
}

export type PageState = "active" | "suspended" | "disposed";
export type ObserverState = "active" | "disposed";

export interface SyntheticTimerOwner<State extends string> {
  readonly state: State;
  pendingCount(): number;
  setTimeout(callback: (delivery: TimerDelivery) => void, milliseconds?: number): TestTimerHandle;
  clearTimeout(handle: unknown): void;
  dispose(): void;
}

export interface SyntheticPage extends SyntheticTimerOwner<PageState> {
  suspend(): void;
  resume(): void;
}

export interface PageResumeTimers {
  readonly pageA: SyntheticPage;
  readonly pageB: SyntheticPage;
  readonly observer: SyntheticTimerOwner<ObserverState>;
  teardown(): void;
}

export declare function createPageResumeTimers(clock: TestClock): PageResumeTimers;
