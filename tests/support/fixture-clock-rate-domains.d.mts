import type { TestClock } from "./clock.mjs";

export interface TestClockRateDomainOptions {
  readonly id: string;
  readonly offsetMs?: number;
  readonly rateNumerator?: number;
  readonly rateDenominator?: number;
}

export interface TestClockRateDomainsOptions {
  readonly timeline: TestClock;
  readonly clients?: readonly TestClockRateDomainOptions[];
}

export interface TestClockRateClient {
  readonly id: string;
  readonly offsetMs: number;
  readonly rateNumerator: number;
  readonly rateDenominator: number;
  isAvailable(): boolean;
  nowMs(): number;
  nowDate(): Date;
  nowIso(): string;
}

export interface TestClockRateDomains {
  readonly timeline: TestClock;
  /** Returns the attached client clock, throwing when id is not attached. */
  client(id: string): TestClockRateClient;
  /** Attach a client at the timeline's current elapsed time. */
  attach(options: TestClockRateDomainOptions): TestClockRateClient;
  ids(): readonly string[];
  nowMs(id: string): number;
  nowDate(id: string): Date;
  nowIso(id: string): string;
}

export declare function createTestClockRateDomains(
  options: TestClockRateDomainsOptions,
): TestClockRateDomains;
