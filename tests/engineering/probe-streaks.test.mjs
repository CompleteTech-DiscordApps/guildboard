import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateSyntheticProbeStreaksV1 } from "../../scripts/engineering/t11-synthetic-probe-streaks.mjs";

const minute = 60_000;
const sample = (offset, outcome) => ({ minute: offset * minute, outcome });
const input = (start, end, observations = [], series = "journey-a") => ({
  series,
  window: {
    start: start * minute,
    end: end * minute,
    schedule: Array.from({ length: end - start }, (_, index) => (start + index) * minute),
  },
  observations,
});

test("orders unsorted scheduled minutes before finding the first trigger", () => {
  const result = evaluateSyntheticProbeStreaksV1([
    input(2, 4, [sample(3, "failed"), sample(2, "failed")]),
    input(0, 2, [sample(1, "failed"), sample(0, "good")]),
  ]);
  assert.equal(result.firstTriggerMinute, 3 * minute);
  assert.deepEqual(result.series[0], {
    series: "journey-a",
    firstTriggerMinute: 3 * minute,
    trailingStreak: { startMinute: minute, endMinute: 3 * minute, length: 3 },
  });
  assert.deepEqual(
    result.windows.map(({ failed, missing, denominator }) => [failed, missing, denominator]),
    [
      [2, 0, 2],
      [1, 0, 2],
    ],
  );
});

test("carries one failure and two missing scheduled observations across adjacent windows", () => {
  const result = evaluateSyntheticProbeStreaksV1([input(0, 1, [sample(0, "failed")]), input(1, 3)]);
  assert.equal(result.firstTriggerMinute, 2 * minute);
  assert.deepEqual(result.series[0].trailingStreak, {
    startMinute: 0,
    endMinute: 2 * minute,
    length: 3,
  });
  assert.deepEqual(
    result.windows.map(({ failed, missing }) => [failed, missing]),
    [
      [1, 0],
      [0, 2],
    ],
  );
});

test("a successful scheduled observation breaks the streak", () => {
  const result = evaluateSyntheticProbeStreaksV1([
    input(0, 6, [
      sample(0, "failed"),
      sample(1, "failed"),
      sample(2, "good"),
      sample(3, "failed"),
      sample(4, "good"),
      sample(5, "failed"),
    ]),
  ]);
  assert.equal(result.firstTriggerMinute, undefined);
  assert.deepEqual(result.series[0].trailingStreak, {
    startMinute: 5 * minute,
    endMinute: 5 * minute,
    length: 1,
  });
});

test("a schedule gap breaks the streak while missing scheduled results remain bad", () => {
  const result = evaluateSyntheticProbeStreaksV1([input(0, 1, [sample(0, "failed")]), input(2, 4)]);
  assert.equal(result.firstTriggerMinute, undefined);
  assert.deepEqual(result.series[0].trailingStreak, {
    startMinute: 2 * minute,
    endMinute: 3 * minute,
    length: 2,
  });
});

test("rejects overlapping windows for the same series", () => {
  assert.equal(
    evaluateSyntheticProbeStreaksV1([input(0, 2), input(1, 3, [sample(1, "failed")])]),
    undefined,
  );
});

test("rejects duplicate observations using the window evaluator", () => {
  assert.equal(
    evaluateSyntheticProbeStreaksV1([input(0, 2, [sample(0, "failed"), sample(0, "good")])]),
    undefined,
  );
});

test("empty input and empty windows preserve empty accounting without a trigger", () => {
  assert.deepEqual(evaluateSyntheticProbeStreaksV1([]), {
    scope: "synthetic",
    windows: [],
    firstTriggerMinute: undefined,
    series: [],
  });
  const result = evaluateSyntheticProbeStreaksV1([input(3, 3)]);
  assert.deepEqual(result.windows, [
    {
      series: "journey-a",
      scope: "synthetic",
      good: 0,
      failed: 0,
      missing: 0,
      denominator: 0,
      coverageComplete: false,
    },
  ]);
  assert.equal(result.firstTriggerMinute, undefined);
  assert.deepEqual(result.series, []);
});
