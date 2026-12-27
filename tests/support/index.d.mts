import type { TestClock, TestClockOptions, UtcTimeInput } from "./clock.mjs";
import type {
  TestCounter,
  TestCounterOptions,
  TestIdSeed,
  TestIdSource,
  TestIdSourceOptions,
} from "./ids.mjs";

export * from "./clock.mjs";
export * from "./ids.mjs";

export interface TestLifecycleContext {
  after(fn: () => void): void;
}

export interface TestSupportOptions {
  readonly clock?: TestClockOptions;
  readonly ids?: TestIdSourceOptions;
  readonly initialTime?: UtcTimeInput;
  readonly initialMonotonicMs?: number;
  readonly maxTimers?: number;
  readonly maxSteps?: number;
  readonly available?: boolean;
  readonly seed?: TestIdSeed;
  readonly namespace?: string;
  readonly maxIssued?: number;
}

export interface TestSupport {
  readonly clock: TestClock;
  readonly ids: TestIdSource;
  createCounter(options?: TestCounterOptions): TestCounter;
}

export declare function createTestSupport(options?: TestSupportOptions): TestSupport;
export declare function createTestSupport(
  context: TestLifecycleContext,
  options?: TestSupportOptions,
): TestSupport;

export * from "./discord.mjs";
