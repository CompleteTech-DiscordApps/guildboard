export declare const DEFAULT_INITIAL_EPOCH_MS: number;
export declare const MAX_EPOCH_MS: number;
export declare const MAX_TIMER_DELAY_MS: number;

export type UtcTimeInput = number | string | Date;

export interface TestTimerHandle {
  readonly id: number;
  readonly kind: "timeout" | "interval";
}

export interface TestClockOptions {
  readonly initialTime?: UtcTimeInput;
  readonly initialMonotonicMs?: number;
  readonly maxTimers?: number;
  readonly maxSteps?: number;
  readonly available?: boolean;
}

export interface TestClock {
  isAvailable(): boolean;
  setAvailable(nextAvailable: boolean): void;
  now(): number;
  nowMs(): number;
  nowIso(): string;
  nowDate(): Date;
  monotonicMs(): number;
  pendingCount(): number;
  nextDueMs(): number | undefined;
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
  clearAll(): number;
  advanceBy(deltaMs: number): number;
  advanceTo(targetTime: UtcTimeInput): number;
  runNext(): boolean;
  runAll(): number;
  advanceByAsync(deltaMs: number): Promise<number>;
  advanceToAsync(targetTime: UtcTimeInput): Promise<number>;
  runNextAsync(): Promise<boolean>;
  runAllAsync(): Promise<number>;
}

export declare function parseUtcTimestampMs(value: UtcTimeInput): number;
export declare function createTestClock(options?: TestClockOptions): TestClock;
