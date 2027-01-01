import type { TestClock, TestClockOptions } from "./clock.mjs";

export interface FixtureClockRaceAction {
  readonly name: string;
  readonly setup: (context: FixtureClockRaceContext) => void | Promise<void>;
}

export interface FixtureClockRaceContext {
  readonly clock: TestClock;
  readonly state: { events: unknown[]; [key: string]: unknown };
  readonly order: readonly string[];
  readonly schedule: number;
}

export interface FixtureClockRaceSchedule {
  readonly schedule: number;
  readonly order: readonly string[];
  readonly fired: number;
  readonly pending: number;
  readonly observation?: unknown;
  readonly error?: Readonly<{ name: string; message: string; action?: string }>;
  readonly cleanupError?: Readonly<{ name: string; message: string }>;
}

export interface FixtureClockRaceSweepOptions {
  readonly actions: readonly FixtureClockRaceAction[];
  /** Milliseconds advanced from the clock's initial time after setup. */
  readonly deadlineMs: number;
  /** Return a normalized value; the helper snapshots it before cleanup. */
  readonly capture: (context: FixtureClockRaceContext) => unknown | Promise<unknown>;
  readonly cleanup?: (context: FixtureClockRaceContext) => void | Promise<void>;
  readonly clockOptions?: TestClockOptions;
  readonly maxSchedules?: number;
  readonly onFixture?: (context: FixtureClockRaceContext) => void | Promise<void>;
}

export interface FixtureClockRaceSweepResult {
  readonly equivalent: boolean;
  readonly schedules: readonly FixtureClockRaceSchedule[];
  readonly firstDivergence?: Readonly<{
    left: FixtureClockRaceSchedule;
    right: FixtureClockRaceSchedule;
  }>;
}

export declare function createFixtureClockRaceSweep(
  options: FixtureClockRaceSweepOptions,
): Promise<FixtureClockRaceSweepResult>;
