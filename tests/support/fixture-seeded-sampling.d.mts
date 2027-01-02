export type FixtureSamplingSeed = number | bigint;

export interface FixtureSamplingStream {
  /** Returns an inclusive integer in [minInclusive, maxInclusive]. */
  integer(minInclusive: number, maxInclusive: number): number;
  /** Selects count entries in deterministic order without replacement. */
  sampleWithoutReplacement<T>(population: readonly T[], count: number): T[];
}

export interface FixtureSeededSampling {
  /** Creates a fresh, independent stream for this printable ASCII name. */
  stream(name: string): FixtureSamplingStream;
}

export declare function createFixtureSeededSampling(seed: FixtureSamplingSeed): FixtureSeededSampling;
