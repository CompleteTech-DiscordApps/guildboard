import type { TestClock, TestTimerHandle } from "./clock.mjs";

export interface TestCalendarClock {
  isAvailable(): boolean;
  setAvailable(available: boolean): void;
  now(): number;
  nowMs(): number;
  nowIso(): string;
  nowDate(): Date;
  monotonicMs(): number;
  pendingCount(): number;
  setTimeout<TArgs extends unknown[]>(
    callback: (...args: TArgs) => void,
    delayMs?: number,
    ...args: TArgs
  ): TestTimerHandle;
  clearTimeout(handle: unknown): void;
  setInterval<TArgs extends unknown[]>(
    callback: (...args: TArgs) => void,
    intervalMs: number,
    ...args: TArgs
  ): TestTimerHandle;
  clearInterval(handle: unknown): void;
  advanceBy(deltaMs: number): number;
  advanceByAsync(deltaMs: number): Promise<number>;
  runNext(): boolean;
  runNextAsync(): Promise<boolean>;
  adjustBy(deltaMs: number): void;
  scheduleAdjustment(delayMs: number, deltaMs: number): TestTimerHandle;
  scheduleAvailability(delayMs: number, available: boolean): TestTimerHandle;
  dispose(): void;
}

export declare function createTestCalendarClock(clock?: TestClock): TestCalendarClock;
