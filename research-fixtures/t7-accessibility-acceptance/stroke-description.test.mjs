import assert from "node:assert/strict";
import { test } from "node:test";

import { describeStroke } from "./stroke-description.mjs";

const describe = (points, options = {}) => describeStroke({ points, units: "scene units", ...options });

test("describes a dot separately and collapses repeated points", () => {
  const result = describe([{ x: 4, y: 7 }, { x: 4, y: 7 }, { x: 4, y: 7 }]);
  assert.equal(result.kind, "dot");
  assert.equal(result.start.x, 4);
  assert.equal(result.end.y, 7);
  assert.equal(result.travelled, 0);
  assert.match(result.description, /^Dot at/);
});

test("caller tolerance suppresses tiny jitter without inflating travelled length", () => {
  const result = describe([{ x: 0, y: 0 }, { x: 0.02, y: 0 }, { x: 2, y: 0 }], { tolerance: 0.05 });
  assert.equal(result.kind, "stroke");
  assert.equal(result.travelled, 2);
  assert.equal(result.end.x, 2);
});

test("preserves reversals and bounds directional detail with an omission count", () => {
  const result = describe([
    { x: 0, y: 0 }, { x: 3, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 2 }, { x: 1, y: 2 },
  ], { runBudget: 2 });
  assert.deepEqual(result.runs.map((run) => run.direction), ["east", "west"]);
  assert.equal(result.omittedRuns, 2);
  assert.match(result.description, /2 additional directional runs are omitted/);
});

test("describes a closed loop and diagonal runs", () => {
  const result = describe([
    { x: 0, y: 0 }, { x: 2, y: 2 }, { x: 4, y: 0 }, { x: 2, y: -2 }, { x: 0, y: 0 },
  ]);
  assert.equal(result.kind, "closed-stroke");
  assert.deepEqual(result.runs.map((run) => run.direction), ["southeast", "northeast", "northwest", "southwest"]);
  assert.equal(result.extent.width, 4);
  assert.equal(result.extent.height, 4);
});

test("handles extreme finite coordinates and rejects overflowing distances", () => {
  const result = describe([{ x: -1e150, y: 0 }, { x: 1e150, y: 0 }]);
  assert.equal(result.kind, "stroke");
  assert.equal(result.runs.length, 1);
  assert.throws(() => describe([{ x: -Number.MAX_VALUE, y: 0 }, { x: Number.MAX_VALUE, y: 0 }]), /numeric range/);
});

test("revoked visibility returns no geometry, description inputs, or metadata", () => {
  const result = describeStroke({
    points: [{ x: 9, y: 9, pressure: [0.1, 0.8], participantId: "private-user" }],
    units: "scene units",
    visible: false,
  });
  assert.deepEqual(result, { visible: false, description: "Stroke details are unavailable." });
  assert.equal(JSON.stringify(result).includes("private-user"), false);
  assert.equal(JSON.stringify(result).includes("pressure"), false);
});

test("summary contains only geometric output, not point pressure or participant metadata", () => {
  const result = describe([
    { x: 0, y: 0, pressure: 0.4, participantId: "private-user" },
    { x: 1, y: 1, pressure: 0.9, participantId: "private-user" },
  ]);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes("pressure"), false);
  assert.equal(serialized.includes("private-user"), false);
  assert.equal(serialized.includes("0.4"), false);
});

test("validates units, tolerance, budget, point count and coordinate shape", () => {
  assert.throws(() => describe([{ x: 0, y: 0 }], { units: "" }), /unit name/);
  assert.throws(() => describe([{ x: 0, y: 0 }], { tolerance: -1 }), /tolerance/);
  assert.throws(() => describe([{ x: 0, y: 0 }], { runBudget: 0 }), /runBudget/);
  assert.throws(() => describe([{ x: NaN, y: 0 }]), /finite x and y/);
  assert.throws(() => describe([]), /scene points/);
});
