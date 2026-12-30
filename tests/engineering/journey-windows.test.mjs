import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateSyntheticJourneyWindowsV1 } from "../../scripts/engineering/t11-synthetic-journey-windows.mjs";

const fiveMinutes = 5 * 60_000;
const window = (start, overrides = {}) => ({
  profile: "pilot",
  journey: "board_open",
  start,
  eligible: 20,
  bad: 2,
  complete: true,
  ...overrides,
});
const series = (result, profile = "pilot", journey = "board_open") =>
  result.series.find((entry) => entry.profile === profile && entry.journey === journey);

test("pages after two consecutive complete windows with at least 20 and strictly over 5% bad", () => {
  const atThreshold = evaluateSyntheticJourneyWindowsV1([
    window(0, { bad: 1 }),
    window(fiveMinutes, { bad: 1 }),
  ]);
  assert.equal(series(atThreshold).ratePage, false);
  assert.equal(series(atThreshold).rateStreak, 0);

  const aboveThreshold = evaluateSyntheticJourneyWindowsV1([
    window(0, { bad: 2 }),
    window(fiveMinutes, { bad: 2 }),
  ]);
  assert.equal(series(aboveThreshold).ratePage, true);
  assert.equal(series(aboveThreshold).rateStreak, 2);
});

test("19 observations and incomplete windows cannot qualify for a rate page", () => {
  const result = evaluateSyntheticJourneyWindowsV1([
    window(0, { eligible: 19, bad: 2 }),
    window(fiveMinutes, { eligible: 20, bad: 2, complete: false }),
  ]);
  assert.equal(series(result).ratePage, false);
  assert.equal(series(result).rateStreak, 0);
  assert.equal(series(result).coverageIncident, false);
  assert.equal(series(result).coverageStreak, 1);
});

test("two consecutive incomplete windows raise coverage independently of rate", () => {
  const result = evaluateSyntheticJourneyWindowsV1([
    window(0, { complete: false, bad: 0 }),
    window(fiveMinutes, { complete: false, bad: 0 }),
  ]);
  assert.equal(series(result).ratePage, false);
  assert.equal(series(result).coverageIncident, true);
  assert.equal(series(result).coverageStreak, 2);
});

test("a complete window, low traffic, or a time gap resets the applicable streak", () => {
  const lowTraffic = evaluateSyntheticJourneyWindowsV1([
    window(0, { complete: false }),
    window(fiveMinutes, { eligible: 19, bad: 19 }),
    window(2 * fiveMinutes, { complete: false }),
  ]);
  assert.equal(series(lowTraffic).coverageStreak, 1);
  assert.equal(series(lowTraffic).coverageIncident, false);

  const gap = evaluateSyntheticJourneyWindowsV1([
    window(0, { bad: 2 }),
    window(2 * fiveMinutes, { bad: 2 }),
  ]);
  assert.equal(series(gap).ratePage, false);
  assert.equal(series(gap).rateStreak, 1);
});

test("board-open and edit remain separate for each profile", () => {
  const result = evaluateSyntheticJourneyWindowsV1([
    window(0, { bad: 2 }),
    window(0, { journey: "edit", bad: 2 }),
    window(fiveMinutes, { bad: 2 }),
    window(fiveMinutes, { journey: "edit", bad: 0 }),
    window(fiveMinutes, { profile: "pilot_b", bad: 2 }),
  ]);
  assert.equal(series(result, "pilot", "board_open").ratePage, true);
  assert.equal(series(result, "pilot", "edit").ratePage, false);
  assert.equal(series(result, "pilot_b", "board_open").ratePage, false);
});

test("rejects inconsistent ordering, duplicate series windows, and invalid counts", () => {
  for (const windows of [
    [window(fiveMinutes), window(0)],
    [window(0), window(0)],
    [window(0, { eligible: -1 })],
    [window(0, { bad: 21 })],
    [window(0, { eligible: 1.5 })],
    [window(0, { complete: "yes" })],
  ])
    assert.equal(evaluateSyntheticJourneyWindowsV1(windows), undefined);
});
