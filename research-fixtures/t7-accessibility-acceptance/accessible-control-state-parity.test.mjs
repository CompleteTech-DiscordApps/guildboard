import assert from "node:assert/strict";
import test from "node:test";

import { compareToolbarStateCaptures } from "./accessible-control-state-parity.mjs";

const control = (actionId, position, state, extra = {}) => ({ actionId, position, state, ...extra });
const capture = (generation, layout, viewId, mountId, controls) => ({ generation, layout, viewId, mountId, controls });
const pair = (visibleControls, accessibleControls, options = {}) => {
  const { generation = "generation-1", visibleLayout = "compact", accessibleLayout = visibleLayout,
    viewId = "editor", visibleMountId = "mount-a", accessibleMountId = visibleMountId } = options;
  return compareToolbarStateCaptures({
    visibleCapture: capture(generation, visibleLayout, viewId, visibleMountId, visibleControls),
    accessibilityCapture: capture(generation, accessibleLayout, viewId, accessibleMountId, accessibleControls),
  });
};
const finding = (result, viewId, actionId, position) => result.comparisons.find((item) =>
  item.viewId === viewId && item.actionId === actionId && item.position === position);

test("reports agreement while keeping pressed and selected as separate indications", () => {
  const result = pair(
    [control("bold", 2, { pressed: true, selected: false, expanded: false, mixed: false, unavailable: false })],
    [control("bold", 2, { pressed: true, selected: false, expanded: false, mixed: false, unavailable: false })],
  );
  assert.deepEqual(finding(result, "editor", "bold", 2), {
    viewId: "editor", actionId: "bold", position: 2,
    agreements: ["pressed", "selected", "expanded", "mixed", "unavailable"], missingEvidence: [], disagreements: [],
  });
});

test("pairs explicit action identity across compact and wide layouts after remount", () => {
  const result = pair(
    [control("undo", 1, { unavailable: false })],
    [control("undo", 4, { unavailable: false })],
    { visibleLayout: "compact", accessibleLayout: "wide", visibleMountId: "before-remount", accessibleMountId: "after-remount" },
  );
  assert.equal(result.comparisons.length, 1);
  assert.equal(result.comparisons[0].actionId, "undo");
  assert.equal(result.comparisons[0].visiblePosition, 1);
  assert.equal(result.comparisons[0].accessibilityPosition, 4);
  assert.deepEqual(result.comparisons[0].agreements, ["unavailable"]);
  assert.deepEqual(result.comparisons[0].disagreements, []);
});

test("reports pressed and selected disagreements independently", () => {
  const result = pair(
    [control("mode", 1, { pressed: true, selected: false })],
    [control("mode", 1, { pressed: false, selected: true })],
  );
  assert.deepEqual(finding(result, "editor", "mode", 1).disagreements, ["pressed", "selected"]);
});

test("keeps the same action in two views and duplicate controls at distinct positions separate", () => {
  const result = compareToolbarStateCaptures({
    visibleCapture: capture("g-2", "compact", "editor", "mount-1", [
      control("zoom-in", 1, { pressed: false }, { instanceId: "first" }), control("zoom-in", 5, { pressed: true }, { instanceId: "second" }),
      control("zoom-in", 1, { pressed: false }, { viewId: "preview", instanceId: "first" }),
      control("zoom-in", 5, { pressed: true }, { viewId: "preview", instanceId: "second" }),
    ]),
    accessibilityCapture: capture("g-2", "wide", "preview", "mount-2", [
      control("zoom-in", 1, { pressed: false }, { instanceId: "first" }), control("zoom-in", 5, { pressed: false }, { instanceId: "second" }),
      control("zoom-in", 1, { pressed: false }, { viewId: "editor", instanceId: "first" }),
      control("zoom-in", 5, { pressed: true }, { viewId: "editor", instanceId: "second" }),
    ]),
  });
  assert.equal(result.comparisons.length, 4);
  assert.deepEqual(result.comparisons.map(({ viewId, position }) => [viewId, position]), [
    ["editor", 1], ["editor", 5], ["preview", 1], ["preview", 5],
  ]);
  assert.deepEqual(finding(result, "editor", "zoom-in", 5).disagreements, []);
  assert.deepEqual(finding(result, "preview", "zoom-in", 5).disagreements, ["pressed"]);
});

test("compares a legitimate mixed selection without deriving pressed or selected", () => {
  const result = pair(
    [control("align", 3, { mixed: true })], [control("align", 3, { mixed: true })],
  );
  assert.deepEqual(finding(result, "editor", "align", 3), {
    viewId: "editor", actionId: "align", position: 3,
    agreements: ["mixed"], missingEvidence: ["pressed", "selected", "expanded", "unavailable"], disagreements: [],
  });
});

test("reports read-only unavailable disagreement at the affected action position", () => {
  const editable = pair(
    [control("draw", 0, { unavailable: false })], [control("draw", 0, { unavailable: false })],
    { generation: "writer-mode" },
  );
  assert.deepEqual(finding(editable, "editor", "draw", 0).agreements, ["unavailable"]);
  const readOnly = pair(
    [control("draw", 0, { unavailable: false })], [control("draw", 0, { unavailable: true })],
    { generation: "read-only-transition" },
  );
  assert.deepEqual(finding(readOnly, "editor", "draw", 0).disagreements, ["unavailable"]);
  assert.equal(finding(readOnly, "editor", "draw", 0).position, 0);
});

test("separates absent evidence from supplied but disagreeing states", () => {
  const result = pair(
    [control("mode", 2, { pressed: true, expanded: false })],
    [control("mode", 2, { expanded: true })],
  );
  assert.deepEqual(finding(result, "editor", "mode", 2).missingEvidence, ["pressed", "selected", "mixed", "unavailable"]);
  assert.deepEqual(finding(result, "editor", "mode", 2).disagreements, ["expanded"]);
  assert.equal(finding(result, "editor", "mode", 2).agreements.includes("pressed"), false);
});

test("rejects captures from different generations", () => {
  assert.throws(() => compareToolbarStateCaptures({
    visibleCapture: capture("g1", "compact", "editor", "m1", []),
    accessibilityCapture: capture("g2", "compact", "editor", "m1", []),
  }), /generation/i);
});

test("rejects malformed state and duplicate action positions within a capture", () => {
  assert.throws(() => pair([control("bold", 0, { pressed: "yes" })], []), /boolean/i);
  assert.throws(() => pair([control("bold", -1, {})], []), /position/i);
  assert.throws(() => pair([
    control("bold", 0, { pressed: true }), control("bold", 0, { pressed: false }),
  ], []), /unique|duplicate/i);
});

test("reports action positions without copying labels or board text", () => {
  const result = pair(
    [control("private-action", 7, { selected: true }, { label: "Do not expose this label", boardText: "Synthetic private board text" })],
    [control("private-action", 7, { selected: false })],
  );
  const serialized = JSON.stringify(result);
  assert.equal(finding(result, "editor", "private-action", 7).position, 7);
  assert.deepEqual(finding(result, "editor", "private-action", 7).disagreements, ["selected"]);
  assert.doesNotMatch(serialized, /Do not expose this label|Synthetic private board text/);
});


test("matches repeated instances when an earlier observation is missing", () => {
  const result = pair(
    [control("mode", 1, { pressed: false }, { instanceId: "first" }),
      control("mode", 5, { pressed: true }, { instanceId: "second" })],
    [control("mode", 5, { pressed: true }, { instanceId: "second" })],
    { visibleLayout: "wide" },
  );
  assert.deepEqual(finding(result, "editor", "mode", 1).missingEvidence, ["pressed", "selected", "expanded", "mixed", "unavailable"]);
  assert.deepEqual(finding(result, "editor", "mode", 1).disagreements, []);
  assert.deepEqual(finding(result, "editor", "mode", 5).agreements, ["pressed"]);
});

test("matches repeated instances by identity when positions swap", () => {
  const result = pair(
    [control("mode", 1, { pressed: false }, { instanceId: "first" }),
      control("mode", 5, { pressed: true }, { instanceId: "second" })],
    [control("mode", 1, { pressed: true }, { instanceId: "second" }),
      control("mode", 5, { pressed: false }, { instanceId: "first" })],
  );
  assert.equal(result.comparisons.length, 2);
  for (const item of result.comparisons) {
    assert.deepEqual(item.agreements, ["pressed"]);
    assert.deepEqual(item.disagreements, []);
    assert.notEqual(item.visiblePosition, item.accessibilityPosition);
  }
});

test("does not guess ambiguous or conflicting instance matches", () => {
  const result = pair(
    [control("mode", 1, { pressed: false }), control("mode", 5, { pressed: true })],
    [control("mode", 5, { pressed: true })],
  );
  assert.equal(result.comparisons.length, 3);
  for (const item of result.comparisons) {
    assert.ok(item.missingEvidence.includes("pressed"));
    assert.deepEqual(item.disagreements, []);
  }
  const conflicting = pair([control("mode", 1, { pressed: true }, { instanceId: "a" })],
    [control("mode", 1, { pressed: false }, { instanceId: "b" })]);
  assert.equal(conflicting.comparisons.length, 2);
  assert.ok(conflicting.comparisons.every((item) => item.missingEvidence.includes("pressed")));
  assert.throws(() => pair([control("mode", 1, {}, { instanceId: "a" }),
    control("mode", 2, {}, { instanceId: "a" })], []), /unique/i);
  assert.throws(() => pair([control("mode", 1, {}, { instanceId: "" })], []), /instanceId/i);
});
