import assert from "node:assert/strict";
import { test } from "node:test";

import { assessTouchSpacing } from "./accessible-touch-spacing.mjs";

const control = (ref, x, y, width, height, extra = {}) => ({
  ref,
  rect: { x, y, width, height },
  ...extra,
});

function conflicts(result) {
  return result.conflicts.map(({ kind, refs }) => `${kind}:${refs.join(",")}`);
}

test("reports exact tangency between an undersized target clearance circle and a large target", () => {
  const result = assessTouchSpacing({
    criterionPx: 44,
    controls: [
      control("small", 0, 0, 24, 24),
      control("large", 34, 0, 44, 44),
    ],
  });

  assert.deepEqual(conflicts(result), ["clearance-circle-target:small,large"]);
  assert.deepEqual(result.assessments.map(({ ref }) => ref), ["small", "large"]);
});

test("does not report a diagonal near miss outside the clearance circle", () => {
  const result = assessTouchSpacing({
    criterionPx: 44,
    controls: [
      control("small", 0, 0, 24, 24),
      control("diagonal", 34, 34, 44, 44),
    ],
  });

  assert.deepEqual(result.conflicts, []);
});

test("compares two undersized targets by their clearance circles, including tangency", () => {
  const result = assessTouchSpacing({
    criterionPx: 44,
    controls: [
      control("first", 0, 0, 24, 24),
      control("second", 44, 0, 24, 24),
    ],
  });

  assert.deepEqual(conflicts(result), ["clearance-circles:first,second"]);
});

test("checks each undersized target's clearance circle against the other target rectangle", () => {
  const reportedGeometry = assessTouchSpacing({
    criterionPx: 44,
    controls: [
      control("first", -20, -20, 40, 40),
      control("second", 14.85, 14.85, 40, 40),
    ],
  });
  const cornerOffset = 22 / Math.sqrt(2);
  const tangentGeometry = assessTouchSpacing({
    criterionPx: 44,
    controls: [
      control("first", -20, -20, 40, 40),
      control("tangent", cornerOffset, cornerOffset, 40, 40),
    ],
  });

  assert.deepEqual(conflicts(reportedGeometry), [
    "clearance-circle-target:first,second",
    "clearance-circle-target:second,first",
  ]);
  assert.deepEqual(conflicts(tangentGeometry), [
    "clearance-circle-target:first,tangent",
    "clearance-circle-target:tangent,first",
  ]);
});

test("reports overlapping hit rectangles as a geometric conflict", () => {
  const result = assessTouchSpacing({
    criterionPx: 44,
    controls: [
      control("small", 0, 0, 24, 24),
      control("overlap", 20, 0, 44, 44),
    ],
  });

  assert.deepEqual(conflicts(result), ["clearance-circle-target:small,overlap"]);
});

test("uses a criterion-diameter clearance circle for undersized targets", () => {
  const edgeTouching = assessTouchSpacing({
    criterionPx: 24,
    controls: [
      control("first", 0, 0, 16, 16),
      control("second", 16, 0, 16, 16),
    ],
  });
  const onePixelGap = assessTouchSpacing({
    criterionPx: 44,
    controls: [
      control("small", 0, 0, 24, 24),
      control("large", 25, 0, 44, 44),
    ],
  });

  assert.deepEqual(conflicts(edgeTouching), [
    "clearance-circles:first,second",
    "clearance-circle-target:first,second",
    "clearance-circle-target:second,first",
  ]);
  assert.deepEqual(conflicts(onePixelGap), ["clearance-circle-target:small,large"]);
});

test("checks a small target against a large neighbor but does not assess a large target's own clearance", () => {
  const result = assessTouchSpacing({
    criterionPx: 44,
    controls: [
      control("small", 0, 0, 24, 24),
      control("large-near", 22, 0, 60, 60),
      control("large-far", 100, 0, 60, 60),
    ],
  });

  assert.deepEqual(conflicts(result), ["clearance-circle-target:small,large-near"]);
  assert.deepEqual(result.assessments.map(({ ref, undersized }) => [ref, undersized]), [
    ["small", true], ["large-near", false], ["large-far", false],
  ]);
});

test("keeps clipped and invalid geometry in incomplete measurements, separate from conflicts and claims", () => {
  const result = assessTouchSpacing({
    criterionPx: 44,
    controls: [
      control("clipped", 0, 0, 24, 24, { clipped: true, exceptionClaim: "legacy layout" }),
      control("invalid", 30, 0, -1, 24, { exceptionClaim: { ticket: "local-claim" } }),
      control("measured", 100, 100, 24, 24),
    ],
  });

  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.incomplete.map(({ ref, reason }) => [ref, reason]), [
    ["clipped", "clipped"], ["invalid", "invalid-geometry"],
  ]);
  assert.deepEqual(result.exceptionClaims, [
    { ref: "clipped", claim: "legacy layout" },
    { ref: "invalid", claim: { ticket: "local-claim" } },
  ]);
});

test("returns stable references in fixture order and preserves translation invariance", () => {
  const controls = [
    control("third", 0, 0, 24, 24),
    control("first", 34, 0, 44, 44),
    control("second", 200, 100, 24, 24),
  ];
  const translated = controls.map((item) => ({
    ...item,
    rect: { ...item.rect, x: item.rect.x - 987, y: item.rect.y + 521 },
  }));
  const base = assessTouchSpacing({ criterionPx: 44, controls });
  const moved = assessTouchSpacing({ criterionPx: 44, controls: translated });

  assert.deepEqual(base.assessments.map(({ ref }) => ref), ["third", "first", "second"]);
  assert.deepEqual(conflicts(base), conflicts(moved));
});

test("rejects invalid criteria and ambiguous stable references", () => {
  assert.throws(() => assessTouchSpacing({ criterionPx: 0, controls: [] }), /criterionPx/);
  assert.throws(() => assessTouchSpacing({ criterionPx: 44, controls: [
    control("same", 0, 0, 24, 24), control("same", 50, 0, 24, 24),
  ] }), /unique/);
});
