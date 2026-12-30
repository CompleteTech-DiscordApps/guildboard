import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeSyntheticJourneyCoverageV1 } from "../../scripts/engineering/t11-synthetic-journey-coverage.mjs";
import { evaluateSyntheticJourneyWindowsV1 } from "../../scripts/engineering/t11-synthetic-journey-windows.mjs";

const noExclusions = () => ({ authorizationDenied: 0, abuse: 0, outOfProfile: 0 });
const input = (overrides = {}) => ({
  journey: "board_open",
  good: 0,
  bad: 0,
  eligibleUnknown: 0,
  unknownEligibility: 0,
  excluded: noExclusions(),
  ...overrides,
});

test("eligible unknown outcomes widen exact bounds and prevent a complete result", () => {
  const result = summarizeSyntheticJourneyCoverageV1(
    input({ good: 2, bad: 1, eligibleUnknown: 2, unknownEligibility: 3 }),
  );

  assert.deepEqual(result.lower, { numerator: 2, denominator: 5, rate: 0.4 });
  assert.deepEqual(result.upper, { numerator: 4, denominator: 5, rate: 0.8 });
  assert.equal(result.eligible, 5);
  assert.equal(result.unknownEligibility, 3);
  assert.equal(result.complete, false);
});

test("coverage output joins the window evaluator using the canonical board_open journey", () => {
  const coverage = summarizeSyntheticJourneyCoverageV1(input({ good: 18, bad: 2 }));
  assert.equal(coverage.journey, "board_open");
  assert.equal(
    summarizeSyntheticJourneyCoverageV1(input({ journey: "board-open", good: 18, bad: 2 })),
    undefined,
  );

  const evaluated = evaluateSyntheticJourneyWindowsV1([
    {
      profile: "pilot",
      journey: coverage.journey,
      start: 0,
      eligible: coverage.eligible,
      bad: coverage.bad,
      complete: coverage.complete,
    },
    {
      profile: "pilot",
      journey: coverage.journey,
      start: 5 * 60_000,
      eligible: coverage.eligible,
      bad: coverage.bad,
      complete: coverage.complete,
    },
  ]);

  assert.deepEqual(evaluated.series[0], {
    profile: "pilot",
    journey: "board_open",
    rateStreak: 2,
    coverageStreak: 0,
    ratePage: true,
    coverageIncident: false,
  });
});

test("unknown eligibility and excluded reasons stay outside the eligible denominator", () => {
  const result = summarizeSyntheticJourneyCoverageV1(
    input({
      journey: "edit",
      good: 3,
      bad: 1,
      unknownEligibility: 7,
      excluded: { authorizationDenied: 2, abuse: 4, outOfProfile: 1 },
    }),
  );

  assert.equal(result.journey, "edit");
  assert.equal(result.eligible, 4);
  assert.deepEqual(result.lower, { numerator: 3, denominator: 4, rate: 0.75 });
  assert.deepEqual(result.upper, { numerator: 3, denominator: 4, rate: 0.75 });
  assert.deepEqual(result.excluded, {
    total: 7,
    reasons: { authorizationDenied: 2, abuse: 4, outOfProfile: 1 },
  });
  assert.equal(result.complete, false);
});

test("denied-only and zero-volume windows have explicit undefined rates", () => {
  for (const summary of [
    input({ excluded: { authorizationDenied: 8, abuse: 0, outOfProfile: 0 } }),
    input(),
  ]) {
    const result = summarizeSyntheticJourneyCoverageV1(summary);
    assert.equal(result.eligible, 0);
    assert.equal(result.defined, false);
    assert.deepEqual(result.lower, { numerator: 0, denominator: 0, rate: undefined });
    assert.deepEqual(result.upper, { numerator: 0, denominator: 0, rate: undefined });
  }
});

test("an all-unknown eligible window is bounded without inventing a rate", () => {
  const result = summarizeSyntheticJourneyCoverageV1(input({ eligibleUnknown: 6 }));
  assert.deepEqual(result.lower, { numerator: 0, denominator: 6, rate: 0 });
  assert.deepEqual(result.upper, { numerator: 6, denominator: 6, rate: 1 });
  assert.equal(result.complete, false);
});

test("known denied exclusions do not change a complete eligible interval", () => {
  const result = summarizeSyntheticJourneyCoverageV1(
    input({ good: 8, bad: 2, excluded: { authorizationDenied: 3, abuse: 0, outOfProfile: 0 } }),
  );
  assert.deepEqual(result.lower, { numerator: 8, denominator: 10, rate: 0.8 });
  assert.deepEqual(result.upper, { numerator: 8, denominator: 10, rate: 0.8 });
  assert.equal(result.complete, true);
});

test("rejects invalid counts, journey names, and malformed exclusion totals", () => {
  const invalid = [
    input({ good: -1 }),
    input({ bad: 1.5 }),
    input({ eligibleUnknown: Number.MAX_SAFE_INTEGER + 1 }),
    input({ unknownEligibility: NaN }),
    input({ journey: "reconnect" }),
    input({ excluded: { authorizationDenied: 1, abuse: 0 } }),
    input({ excluded: { authorizationDenied: 1, abuse: 0, outOfProfile: 0, extra: 0 } }),
    input({ excluded: { authorizationDenied: -1, abuse: 0, outOfProfile: 0 } }),
    input({ excluded: { authorizationDenied: 1, abuse: 0, outOfProfile: 0.5 } }),
  ];
  for (const summary of invalid)
    assert.equal(summarizeSyntheticJourneyCoverageV1(summary), undefined);
  assert.equal(summarizeSyntheticJourneyCoverageV1(null), undefined);
});

test("rejects eligible and exclusion sums that exceed the safe integer range", () => {
  assert.equal(
    summarizeSyntheticJourneyCoverageV1(
      input({ good: Number.MAX_SAFE_INTEGER, eligibleUnknown: 1 }),
    ),
    undefined,
  );
  assert.equal(
    summarizeSyntheticJourneyCoverageV1(
      input({
        excluded: { authorizationDenied: Number.MAX_SAFE_INTEGER, abuse: 1, outOfProfile: 0 },
      }),
    ),
    undefined,
  );
});

test("accepts safe totals at the integer boundary", () => {
  const result = summarizeSyntheticJourneyCoverageV1(
    input({ good: Number.MAX_SAFE_INTEGER - 2, bad: 1, eligibleUnknown: 1 }),
  );
  assert.equal(result.eligible, Number.MAX_SAFE_INTEGER);
  assert.equal(result.lower.numerator, Number.MAX_SAFE_INTEGER - 2);
  assert.equal(result.upper.numerator, Number.MAX_SAFE_INTEGER - 1);
});
