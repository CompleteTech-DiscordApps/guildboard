import assert from "node:assert/strict";
import { test } from "node:test";
import {
  measureMaximumDeviation,
  measureStrokeReduction,
} from "./stroke-reduction.mjs";

const options = (tolerance, maxPoints, other = {}) => ({ tolerance, maxPoints, ...other });

const cases = [
  {
    name: "straight trace",
    samples: [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]],
    tolerance: 0,
    maxPoints: 2,
    retainedCount: 2,
    maximumDeviation: 0,
  },
  {
    name: "hairpin",
    samples: [[0, 0], [2, 0], [4, 0], [4, 1], [4, 2], [2, 2.2], [0, 2]],
    tolerance: 0.5,
    maxPoints: 4,
    retainedCount: 4,
    maximumDeviation: Math.hypot(0, 2.2 - 2),
  },
  {
    name: "closed loop",
    samples: [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]],
    tolerance: 0,
    maxPoints: 5,
    retainedCount: 5,
    maximumDeviation: 0,
  },
  {
    name: "repeated coordinates",
    samples: [[0, 0], [0, 0], [1, 0], [1, 0], [2, 0], [2, 0]],
    tolerance: 0,
    maxPoints: 2,
    retainedCount: 2,
    maximumDeviation: 0,
  },
  {
    name: "sharp corner",
    samples: [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]],
    tolerance: 0,
    maxPoints: 3,
    retainedCount: 3,
    maximumDeviation: 0,
  },
  {
    name: "zero tolerance keeps every non-collinear sample",
    samples: [[0, 0], [1, 1], [2, 0], [3, 1], [4, 0]],
    tolerance: 0,
    maxPoints: 5,
    retainedCount: 5,
    maximumDeviation: 0,
  },
];

for (const scenario of cases) {
  test(`${scenario.name}: records input and retained counts within tolerance`, () => {
    const before = structuredClone(scenario.samples);
    const result = measureStrokeReduction(
      scenario.samples,
      options(scenario.tolerance, scenario.maxPoints),
    );
    assert.equal(result.ok, true);
    assert.equal(result.inputCount, scenario.samples.length);
    assert.equal(result.retainedCount, scenario.retainedCount);
    assert.equal(result.maximumDeviation, scenario.maximumDeviation);
    assert.ok(result.maximumDeviation <= scenario.tolerance);
    assert.deepEqual(scenario.samples, before);
    assert.notEqual(result.points, scenario.samples);
    assert.deepEqual(result.points, result.retainedIndices.map((index) => before[index]));
    assert.equal(result.points[0], scenario.samples[0]);
    assert.equal(result.points.at(-1), scenario.samples.at(-1));
    assert.deepEqual(result.retainedIndices, [...result.retainedIndices].sort((a, b) => a - b));
  });
}

test("a long straight trace fits the point cap within the bounded work budget", () => {
  const samples = Array.from({ length: 5_000 }, (_, index) => [index, 0]);
  const result = measureStrokeReduction(samples, options(0, 1_024));
  assert.equal(result.ok, true);
  assert.equal(result.inputCount, 5_000);
  assert.equal(result.retainedCount, 2);
  assert.deepEqual(result.points, [[0, 0], [4_999, 0]]);
  assert.ok(result.workUnits <= 1_000_000);
});

test("the independent deviation pass measures each retained segment span", () => {
  const samples = [[0, 0], [1, 2], [2, 1], [3, 0]];
  assert.deepEqual(measureMaximumDeviation(samples, [0, 3], 4), {
    ok: true,
    maximumDeviation: 2,
    workUnits: 4,
  });
  assert.deepEqual(measureMaximumDeviation(samples, [0, 3], 3), {
    ok: false,
    code: "work_limit_exceeded",
    inputCount: 4,
  });
});

test("too many retained points are reported without returning a decimated path", () => {
  const samples = [[0, 0], [1, 1], [2, 0], [3, 1], [4, 0]];
  const result = measureStrokeReduction(samples, options(0, 2));
  assert.deepEqual(result, {
    ok: false,
    code: "too_many_points",
    inputCount: 5,
    retainedCount: 5,
    workUnits: 6,
  });
  assert.equal("points" in result, false);
});

test("input and work bounds fail explicitly", () => {
  const samples = [[0, 0], [1, 1], [2, 0], [3, 1], [4, 0]];
  assert.deepEqual(measureStrokeReduction(samples, options(0, 5, { maxInputPoints: 4 })), {
    ok: false,
    code: "input_limit_exceeded",
    inputCount: 5,
  });
  const workLimited = measureStrokeReduction(
    samples,
    options(0, 5, { maxWorkUnits: 1 }),
  );
  assert.equal(workLimited.ok, false);
  assert.equal(workLimited.code, "work_limit_exceeded");
  assert.equal(workLimited.inputCount, 5);
});

test("the independent verification pass shares the total work budget", () => {
  const result = measureStrokeReduction([[0, 0], [1, 0]], options(0, 2, { maxWorkUnits: 1 }));
  assert.deepEqual(result, {
    ok: false,
    code: "work_limit_exceeded",
    inputCount: 2,
    retainedCount: 2,
    workUnits: 0,
  });
});

test("malformed samples and invalid tolerances are rejected without mutation", () => {
  const malformed = [[0, 0], [1, Number.NaN], [2, 0]];
  const before = structuredClone(malformed);
  assert.equal(measureStrokeReduction(malformed, options(1, 3)).code, "invalid_input");
  assert.equal(measureStrokeReduction([[0, 0], [1, 1]], options(-1, 2)).code, "invalid_options");
  assert.equal(measureStrokeReduction([[0, 0], [1, 1]], options(Infinity, 2)).code, "invalid_options");
  assert.deepEqual(malformed, before);
});
