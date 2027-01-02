import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateSyntheticProbeWindowV1 } from "../../scripts/engineering/t11-synthetic-probe-window.mjs";
import { evaluateSyntheticProbeRollingBudgetV1 } from "../../scripts/engineering/t11-probe-rolling-budget.mjs";

const minute = 60_000;
const windowFor = (start, count) => ({
  start,
  end: start + count * minute,
  schedule: Array.from({ length: count }, (_, index) => start + index * minute),
});
const observationsFor = (window, bad = new Set(), missing = new Set()) =>
  window.schedule.flatMap((time, index) =>
    missing.has(index) ? [] : [{ minute: time, outcome: bad.has(index) ? "failed" : "good" }],
  );

test("reports the 216-minute allowance and 217-minute breach in a full window", () => {
  const input = windowFor(0, 43_200);
  for (const badCount of [216, 217]) {
    const observations = observationsFor(
      input,
      new Set(Array.from({ length: badCount }, (_, i) => i)),
    );
    const result = evaluateSyntheticProbeRollingBudgetV1(input, observations).at(-1);
    assert.equal(result.denominator, 43_200);
    assert.equal(result.failed, badCount);
    assert.equal(result.missing, 0);
    assert.equal(result.allowedBadMinutes, 216);
    assert.equal(result.remainingBadMinutes, 216 - badCount);
    assert.equal(result.withinBudget, badCount === 216);
    assert.equal(result.coverageComplete, true);
    assert.equal(result.objectiveMet, badCount === 216);
  }
});

test("a missing probe blocks the objective until it leaves the 30-day window", () => {
  const input = windowFor(0, 43_201);
  const observations = observationsFor(input, new Set(), new Set([0]));
  const rows = evaluateSyntheticProbeRollingBudgetV1(input, observations);

  const incomplete = rows[43_199];
  assert.equal(incomplete.denominator, 43_200);
  assert.equal(incomplete.good, 43_199);
  assert.equal(incomplete.missing, 1);
  assert.equal(incomplete.remainingBadMinutes, 215);
  assert.equal(incomplete.withinBudget, true);
  assert.equal(incomplete.coverageComplete, false);
  assert.equal(incomplete.objectiveMet, false);

  const complete = rows[43_200];
  assert.equal(complete.missing, 0);
  assert.equal(complete.remainingBadMinutes, 216);
  assert.equal(complete.coverageComplete, true);
  assert.equal(complete.objectiveMet, true);
});

test("tracks failed and missing maintenance minutes separately as they enter and expire", () => {
  const input = windowFor(0, 43_202);
  const observations = observationsFor(input, new Set([0, 43_201]), new Set([43_200]));
  const rows = evaluateSyntheticProbeRollingBudgetV1(input, observations);
  assert.deepEqual([rows[43_199].failed, rows[43_199].missing, rows[43_199].badMinutes], [1, 0, 1]);
  assert.deepEqual([rows[43_200].failed, rows[43_200].missing, rows[43_200].badMinutes], [0, 1, 1]);
  assert.deepEqual([rows[43_201].failed, rows[43_201].missing, rows[43_201].badMinutes], [1, 1, 2]);
  assert.equal(rows[43_200].start, minute);
  assert.equal(rows[43_201].start, 2 * minute);
});

test("keeps partial history visible without claiming a complete 30-day objective", () => {
  const input = windowFor(0, 3);
  const rows = evaluateSyntheticProbeRollingBudgetV1(input, [
    { minute: 0, outcome: "good" },
    { minute: minute, outcome: "good" },
  ]);
  assert.equal(rows.length, 3);
  assert.equal(rows[1].withinBudget, true);
  assert.equal(rows[1].coverageComplete, false);
  assert.equal(rows[1].objectiveMet, false);
  assert.deepEqual(
    [rows[2].denominator, rows[2].missing, rows[2].allowedBadMinutes, rows[2].remainingBadMinutes],
    [3, 1, 0, -1],
  );
  assert.equal(rows[2].withinBudget, false);
  assert.equal(rows[2].coverageComplete, false);
  assert.equal(rows[2].objectiveMet, false);
});

test("aligns the 30-day window across leap day", () => {
  const start = Date.parse("2024-01-31T00:00:00Z");
  const input = windowFor(start, 43_201);
  const rows = evaluateSyntheticProbeRollingBudgetV1(input, observationsFor(input));
  const last = rows.at(-1);
  assert.equal(last.start, start + minute);
  assert.equal(last.end, Date.parse("2024-03-01T00:01:00Z"));
  assert.equal(last.denominator, 43_200);
  assert.equal(last.coverageComplete, true);
});

test("matches independent fixed-window evaluations at partial and overlapping boundaries", () => {
  const input = windowFor(0, 43_203);
  const bad = new Set([0, 17, 43_200]);
  const missing = new Set([43_201]);
  const observations = observationsFor(input, bad, missing);
  const rows = evaluateSyntheticProbeRollingBudgetV1(input, observations);

  for (const index of [0, 42_000, 43_199, 43_200, 43_201, 43_202]) {
    const actual = rows[index];
    const expectedWindow = {
      start: actual.start,
      end: actual.end,
      schedule: input.schedule.slice(Math.max(0, index - 43_199), index + 1),
    };
    const expectedObservations = observations.filter(
      (item) => item.minute >= actual.start && item.minute < actual.end,
    );
    const expected = evaluateSyntheticProbeWindowV1(expectedWindow, expectedObservations);
    assert.deepEqual(
      [actual.good, actual.failed, actual.missing, actual.denominator],
      [expected.good, expected.failed, expected.missing, expected.denominator],
    );
  }
});

test("rejects duplicated schedule slots and observations under the existing window rules", () => {
  const duplicateSchedule = windowFor(0, 2);
  duplicateSchedule.schedule[1] = duplicateSchedule.schedule[0];
  assert.equal(evaluateSyntheticProbeRollingBudgetV1(duplicateSchedule, []), undefined);

  const input = windowFor(0, 2);
  assert.equal(
    evaluateSyntheticProbeRollingBudgetV1(input, [
      { minute: 0, outcome: "good" },
      { minute: 0, outcome: "failed" },
    ]),
    undefined,
  );
  assert.equal(evaluateSyntheticProbeRollingBudgetV1({ ...input, schedule: [0] }, []), undefined);
});
