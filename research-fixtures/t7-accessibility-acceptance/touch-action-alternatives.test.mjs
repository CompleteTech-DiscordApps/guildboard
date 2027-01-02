import assert from "node:assert/strict";
import test from "node:test";
import { checkTouchActionAlternatives } from "./touch-action-alternatives.mjs";

const action = (id, outcome, extra = {}) => ({
  id,
  board: "board-a",
  role: "editor",
  layout: "wide",
  visible: true,
  enabled: true,
  pointerCount: 1,
  outcome,
  ...extra,
});
const gesture = (id, outcome, extra = {}) => ({
  id,
  board: "board-a",
  role: "editor",
  layout: "wide",
  outcome,
  ...extra,
});

test("matches equivalent visible, enabled single-pointer actions in the same scope", () => {
  const result = checkTouchActionAlternatives({
    actions: [action("zoom-in-button", "zoom.in")],
    gestures: [gesture("pinch-in", "zoom.in", { multipoint: true })],
  });
  assert.deepEqual(result.matches, [{ gestureId: "pinch-in", actionIds: ["zoom-in-button"] }]);
  assert.deepEqual(result.missingAlternatives, []);
});

test("resolves menu sequences, including nested menus, with bounded graph traversal", () => {
  const result = checkTouchActionAlternatives({
    actions: [
      action("view-menu", null, { children: ["zoom-menu"] }),
      action("zoom-menu", null, { children: ["zoom-in"] }),
      action("zoom-in", "zoom.in"),
    ],
    gestures: [gesture("pinch", "zoom.in", { pathDependent: true })],
  });
  assert.deepEqual(result.matches, [{ gestureId: "pinch", actionIds: ["view-menu", "zoom-menu", "zoom-in"] }]);
  assert.deepEqual(result.cycles, []);
});

test("honors compact layout and keyboard-only single-pointer substitutes", () => {
  const result = checkTouchActionAlternatives({
    actions: [
      action("wide-only", "canvas.pan", { layout: "wide" }),
      action("keyboard-pan", "canvas.pan", { layout: "compact", pointerCount: 0, keyboard: true }),
    ],
    gestures: [gesture("two-finger-pan", "canvas.pan", { layout: "compact", multipoint: true })],
  });
  assert.deepEqual(result.matches, [{ gestureId: "two-finger-pan", actionIds: ["keyboard-pan"] }]);
});

test("scopes duplicate outcome names to their board", () => {
  const result = checkTouchActionAlternatives({
    actions: [
      action("board-a-save", "document.save"),
      action("board-b-save", "document.save", { board: "board-b" }),
    ],
    gestures: [gesture("board-b-gesture", "document.save", { board: "board-b" })],
  });
  assert.deepEqual(result.matches, [{ gestureId: "board-b-gesture", actionIds: ["board-b-save"] }]);
});

test("does not expose hidden editor controls to viewers and reports missing alternatives", () => {
  const result = checkTouchActionAlternatives({
    actions: [action("hidden-delete", "object.delete", { visible: false })],
    gestures: [gesture("viewer-delete-gesture", "object.delete", { role: "viewer" })],
  });
  assert.deepEqual(result.matches, []);
  assert.deepEqual(result.missingAlternatives, [{ gestureId: "viewer-delete-gesture", outcome: "object.delete" }]);
  assert.deepEqual(result.unreachableControls.map(({ actionId }) => actionId), []);
});

test("reports unreachable controls, disabled steps, and cycles without accepting them", () => {
  const result = checkTouchActionAlternatives({
    actions: [
      action("disabled-menu", null, { enabled: false, children: ["disabled-zoom"] }),
      action("disabled-zoom", "zoom.in", { enabled: false }),
      action("cycle-a", null, { children: ["cycle-b"] }),
      action("cycle-b", null, { children: ["cycle-a"] }),
    ],
    gestures: [gesture("pinch", "zoom.in", { multipoint: true })],
  });
  assert.deepEqual(result.matches, []);
  assert.deepEqual(result.missingAlternatives, [{ gestureId: "pinch", outcome: "zoom.in" }]);
  assert.deepEqual(result.disabledSteps.map(({ actionId }) => actionId), ["disabled-menu", "disabled-zoom"]);
  assert.equal(result.unreachableControls.some(({ actionId }) => actionId === "cycle-a"), true);
  assert.equal(result.cycles.length, 1);
  assert.deepEqual(result.cycles[0].actionIds, ["cycle-a", "cycle-b", "cycle-a"]);
});

test("reports scoped unreachable controls and validates graph references", () => {
  assert.throws(() => checkTouchActionAlternatives({
    actions: [action("menu", null, { children: ["absent"] })],
    gestures: [],
  }), /unknown child action/);
});

test("bounds traversal and rejects malformed inputs", () => {
  assert.throws(() => checkTouchActionAlternatives({ actions: [], gestures: [], maxStates: 0 }), /maxStates/);
  assert.throws(() => checkTouchActionAlternatives({ actions: [action("x", "x"), action("x", "x")], gestures: [] }), /unique action ids/);
});
