import assert from "node:assert/strict";
import { test } from "node:test";

import { assessFocusPaint, createFocusPaintEvaluator } from "./accessible-focus-paint.mjs";

const base = {
  boardId: "board-a",
  controlId: "save",
  target: { x: 10, y: 10, width: 20, height: 12 },
  ring: { x: 8, y: 8, width: 24, height: 16 },
  clips: [{ x: 0, y: 0, width: 100, height: 100 }],
  occluders: [],
};

test("returns visible for an unobscured focus ring and nonoverlapping visible strips", () => {
  const result = assessFocusPaint(base);
  assert.equal(result.status, "visible");
  assert.deepEqual(result.affectedEdges, []);
  assert.equal(result.visibleArea, 384);
  assert.deepEqual(result.visibleStrips, [{ x: 8, y: 8, width: 24, height: 16 }]);
});

test("unions overlapping sticky occluders without double-counting their area", () => {
  const result = assessFocusPaint({
    ...base,
    occluders: [
      { x: 8, y: 8, width: 15, height: 6, kind: "sticky" },
      { x: 16, y: 8, width: 16, height: 6, kind: "sticky" },
    ],
  });
  assert.equal(result.status, "partial");
  assert.equal(result.visibleArea, 240);
  assert.deepEqual(result.affectedEdges, ["top", "right", "left"]);
  assert.equal(result.visibleStrips.reduce((sum, rect) => sum + rect.width * rect.height, 0), 240);
});

test("fractional zoom and coordinates preserve fractional visible geometry", () => {
  const result = assessFocusPaint({
    ...base,
    ring: { x: 1.25, y: 2.5, width: 10.5, height: 8.25 },
    target: { x: 1.75, y: 3, width: 9.5, height: 7.25 },
    clips: [{ x: 1.25, y: 2.5, width: 7.125, height: 8.25 }],
  });
  assert.equal(result.status, "partial");
  assert.equal(result.visibleArea, 58.78125);
  assert.deepEqual(result.affectedEdges, ["top", "right", "bottom"]);
});

test("rounding at fractional clip edges keeps a fully visible focus ring visible", () => {
  const result = assessFocusPaint({
    ...base,
    ring: { x: 2.8, y: 2.7, width: 2.4, height: 1 },
    target: { x: 3, y: 2.8, width: 1, height: 0.5 },
    clips: [{ x: 1.7, y: 2.4, width: 3.6, height: 3.5 }],
  });
  assert.equal(result.status, "visible");
  assert.equal(result.visibleArea, 2.4);
  assert.deepEqual(result.affectedEdges, []);
});

test("a rounded zero-width target and clip touch is obscured", () => {
  const result = assessFocusPaint({
    ...base,
    target: { x: 0.2, y: 10, width: 2.7, height: 12 },
    clips: [{ x: 2.9, y: 0, width: 100, height: 100 }],
  });
  assert.equal(result.targetStatus, "obscured");
});

test("a visible target is partial when clipping cuts only its focus outline", () => {
  const result = assessFocusPaint({
    ...base,
    ring: { x: 8, y: 8, width: 24, height: 16 },
    target: { x: 10, y: 10, width: 20, height: 12 },
    clips: [{ x: 8, y: 8, width: 23.5, height: 16 }],
  });
  assert.equal(result.targetStatus, "visible");
  assert.equal(result.status, "partial");
  assert.deepEqual(result.affectedEdges, ["top", "right", "bottom"]);
});

test("a sticky toolbar covering the complete focused target and ring reports fully obscured", () => {
  const result = assessFocusPaint({ ...base, occluders: [{ ...base.ring, kind: "toolbar" }] });
  assert.equal(result.status, "obscured");
  assert.equal(result.targetStatus, "obscured");
  assert.equal(result.visibleArea, 0);
  assert.deepEqual(result.affectedEdges, ["top", "right", "bottom", "left"]);
});

test("multiple scroll clips are intersected and clipped edges are identified", () => {
  const result = assessFocusPaint({
    ...base,
    clips: [
      { x: 0, y: 0, width: 25, height: 100 },
      { x: 8, y: 0, width: 100, height: 100 },
    ],
  });
  assert.equal(result.status, "partial");
  assert.deepEqual(result.affectedEdges, ["top", "right", "bottom"]);
});

test("unsupported or malformed geometry is indeterminate rather than guessed", () => {
  for (const input of [
    { ...base, ring: { ...base.ring, width: Number.NaN } },
    { ...base, clips: [{ x: 0, y: 0, width: -1, height: 20 }] },
    { ...base, occluders: [{ x: 0, y: 0, width: 10, height: 10, kind: "unknown" }] },
    { ...base, ring: { ...base.ring, rotation: 10 } },
  ]) {
    assert.equal(assessFocusPaint(input).status, "indeterminate");
  }
});

test("evaluator transitions replace an observation and isolate equal control IDs by board", () => {
  const evaluator = createFocusPaintEvaluator();
  const first = evaluator.observe(base);
  const otherBoard = evaluator.observe({ ...base, boardId: "board-b", ring: { x: 30, y: 30, width: 8, height: 8 } });
  assert.equal(first.status, "visible");
  assert.equal(otherBoard.status, "visible");
  assert.equal(evaluator.get("board-a", "save").visibleArea, 384);
  assert.equal(evaluator.get("board-b", "save").visibleArea, 64);

  const updated = evaluator.observe({ ...base, occluders: [{ x: 8, y: 8, width: 24, height: 16, kind: "sticky" }] });
  assert.equal(updated.status, "obscured");
  assert.equal(evaluator.get("board-b", "save").visibleArea, 64);
  assert.equal(evaluator.get("board-a", "save").status, "obscured");
});

test("invalid evaluator keys do not corrupt existing observations", () => {
  const evaluator = createFocusPaintEvaluator();
  evaluator.observe(base);
  assert.throws(() => evaluator.observe({ ...base, boardId: "" }), TypeError);
  assert.equal(evaluator.get("board-a", "save").status, "visible");
  assert.equal(evaluator.get("missing", "save"), undefined);
});
