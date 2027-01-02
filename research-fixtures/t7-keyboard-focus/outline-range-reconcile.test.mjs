import assert from "node:assert/strict";
import test from "node:test";
import {
  beginAccessibleRangeGesture,
  cancelAccessibleRangeGesture,
  extendAccessibleRangeGesture,
} from "./outline-range-reconcile.mjs";

const objects = (...ids) => ids.map((id) => ({ id, visible: true }));
const state = (focusId, selectedIds, anchorId) => ({ focusId, selectedIds, anchorId });

function started(ids = ["a", "b", "c", "d"], anchor = "b", scopeId = "board-1") {
  const initial = state(anchor, [anchor], anchor);
  return beginAccessibleRangeGesture(initial, objects(...ids), scopeId);
}

test("reversed extension uses the gesture snapshot anchor and order", () => {
  const begin = started(["a", "b", "c", "d"], "c");
  const result = extendAccessibleRangeGesture(begin.gesture, begin.state, objects("a", "b", "c", "d"), "a", "board-1");
  assert.equal(result.status, "updated");
  assert.deepEqual(result.state, state("a", ["a", "b", "c"], "c"));
  assert.deepEqual(result.addedIds, ["a", "b"]);
  assert.deepEqual(result.removedIds, []);
});

test("deleting the focused endpoint reconciles it before the next extension", () => {
  const begin = started(["a", "b", "c", "d"], "a");
  const focused = state("c", ["a", "b", "c"], "a");
  const result = extendAccessibleRangeGesture(begin.gesture, focused, objects("a", "b", "d"), "d", "board-1");
  assert.equal(result.status, "outline-changed");
  assert.deepEqual(result.state, state("d", ["a", "b", "d"], "a"));
  assert.deepEqual(result.removedIds, []);
  assert.ok(result.changed.includes("visibility-changed"));
});

test("hiding an intermediate item removes it and reports only visible deltas", () => {
  const begin = started(["a", "b", "c", "d"], "a");
  const result = extendAccessibleRangeGesture(
    begin.gesture,
    state("b", ["a", "b", "c"], "a"),
    [{ id: "a" }, { id: "b" }, { id: "c", visible: false }, { id: "d" }],
    "d",
    "board-1",
  );
  assert.deepEqual(result.state, state("d", ["a", "b", "d"], "a"));
  assert.deepEqual(result.addedIds, ["d"]);
  assert.deepEqual(result.removedIds, []);
  assert.ok(result.changed.includes("visibility-changed"));
});

test("reordering and insertion are detected and inserted objects stay out of the old range", () => {
  const begin = started(["a", "b", "c", "d"], "b");
  const result = extendAccessibleRangeGesture(
    begin.gesture,
    begin.state,
    objects("d", "new", "c", "b", "a"),
    "d",
    "board-1",
  );
  assert.equal(result.status, "outline-changed");
  assert.deepEqual(result.state.selectedIds, ["d", "c", "b"]);
  assert.ok(result.changed.includes("reordered"));
  assert.ok(result.changed.includes("inserted"));
  assert.equal(result.state.selectedIds.includes("new"), false);
});

test("same IDs in a replacement board require a fresh anchor", () => {
  const begin = started(["a", "b", "c"], "b", "board-old");
  const result = extendAccessibleRangeGesture(begin.gesture, begin.state, objects("a", "b", "c"), "c", "board-new");
  assert.equal(result.status, "reanchor-required");
  assert.deepEqual(result.state, state("c", [], null));
  assert.deepEqual(result.addedIds, []);
  assert.deepEqual(result.removedIds, ["b"]);
  assert.deepEqual(result.changed, ["scope-changed"]);
  assert.equal(result.state.anchorId, null);
  assert.equal(result.gesture, null);
});

test("cancellation followed by a new gesture snapshots newly inserted objects", () => {
  const first = started(["a", "b", "c"], "b");
  assert.equal(cancelAccessibleRangeGesture(first.gesture), null);
  const fresh = beginAccessibleRangeGesture(first.state, objects("a", "b", "new", "c"), "board-1");
  const result = extendAccessibleRangeGesture(fresh.gesture, fresh.state, objects("a", "b", "new", "c"), "c", "board-1");
  assert.deepEqual(result.state.selectedIds, ["b", "new", "c"]);
});

test("focus-only state supplies the anchor for a new range gesture", () => {
  const begin = beginAccessibleRangeGesture(state("b", [], null), objects("a", "b", "c"), "board-1");
  assert.equal(begin.gesture.anchorId, "b");
  const result = extendAccessibleRangeGesture(begin.gesture, begin.state, objects("a", "b", "c"), "c", "board-1");
  assert.equal(result.status, "updated");
  assert.deepEqual(result.state, state("c", ["b", "c"], "b"));
  assert.deepEqual(result.addedIds, ["b", "c"]);
});

test("a removed anchor clears the old gesture and demands a fresh anchor", () => {
  const begin = started(["a", "b", "c"], "a");
  const result = extendAccessibleRangeGesture(begin.gesture, begin.state, objects("b", "c"), "c", "board-1");
  assert.equal(result.status, "reanchor-required");
  assert.equal(result.state.anchorId, null);
  assert.equal(result.gesture, null);
});

test("a fresh gesture uses focus after an old anchor is removed", () => {
  const begin = started(["a", "b", "c"], "a");
  const cleared = extendAccessibleRangeGesture(begin.gesture, begin.state, objects("b", "c"), "c", "board-1");
  const fresh = beginAccessibleRangeGesture(cleared.state, objects("b", "c"), "board-1");
  assert.equal(fresh.gesture.anchorId, "c");
  const result = extendAccessibleRangeGesture(fresh.gesture, fresh.state, objects("b", "c"), "b", "board-1");
  assert.equal(result.status, "updated");
  assert.deepEqual(result.state, state("b", ["b", "c"], "c"));
});
