import assert from "node:assert/strict";
import test from "node:test";
import { reconcileOutlineFocus } from "./outline-focus-continuity.mjs";

const objects = (...ids) => ids.map((id) => ({ id }));
const state = (focusId = null, selectedIds = [], anchorId = null) => ({ focusId, selectedIds, anchorId });
const reconcile = (overrides = {}) => reconcileOutlineFocus({
  previousOrder: objects("a", "b", "c", "d"),
  nextOrder: objects("a", "b", "c", "d"),
  state: state("b", ["b"], "b"),
  previousBoardId: "board-1",
  nextBoardId: "board-1",
  authorized: true,
  containerId: "outline",
  ...overrides,
});

test("retains a surviving focused ID after simultaneous deletion and sorting", () => {
  const result = reconcile({
    previousOrder: objects("a", "b", "c", "d", "e"),
    nextOrder: objects("e", "c", "b"),
    state: state("c", ["a", "c", "e"], "a"),
  });

  assert.equal(result.focusId, "c");
  assert.deepEqual(result.selection, state("c", ["e", "c"], null));
});

test("insertion before focus preserves the focused identity", () => {
  const result = reconcile({
    previousOrder: objects("a", "b", "c"),
    nextOrder: objects("new", "a", "b", "c"),
    state: state("b", ["a", "b"], "a"),
  });

  assert.equal(result.focusId, "b");
  assert.deepEqual(result.selection, state("b", ["a", "b"], "a"));
});

test("when focus is removed, chooses the nearest surviving successor in old order", () => {
  const result = reconcile({
    previousOrder: objects("a", "b", "c", "d", "e"),
    nextOrder: objects("e", "d", "a"),
    state: state("c", ["a", "c", "d"], "c"),
  });

  assert.equal(result.focusId, "d");
  assert.deepEqual(result.selection, state("d", ["d", "a"], null));
});

test("when no successor survives, chooses the nearest surviving predecessor", () => {
  const result = reconcile({
    previousOrder: objects("a", "b", "c", "d"),
    nextOrder: objects("a"),
    state: state("c", ["b", "c", "d"], "b"),
  });

  assert.equal(result.focusId, "a");
  assert.deepEqual(result.selection, state("a", [], null));
});

test("a removed range anchor is dropped without changing the surviving selection", () => {
  const result = reconcile({
    previousOrder: objects("a", "b", "c", "d"),
    nextOrder: objects("b", "c", "d"),
    state: state("c", ["a", "c", "d"], "a"),
  });

  assert.equal(result.focusId, "c");
  assert.deepEqual(result.selection, state("c", ["c", "d"], null));
});

test("empty outlines fall back to the caller container and clear selection state", () => {
  const result = reconcile({
    previousOrder: objects("a", "b"),
    nextOrder: [],
    state: state("b", ["a", "b"], "a"),
  });

  assert.equal(result.focusId, "outline");
  assert.deepEqual(result.selection, state(null, [], null));
});

test("the same object ID on another board does not retain focus or selection", () => {
  const result = reconcile({
    previousOrder: objects("same", "other"),
    nextOrder: objects("same"),
    state: state("same", ["same"], "same"),
    previousBoardId: "board-1",
    nextBoardId: "board-2",
  });

  assert.deepEqual(result, { focusId: null, selection: state(null, [], null) });
});

test("unavailable access clears focus, selection, and anchor", () => {
  const result = reconcile({ authorized: false });
  assert.deepEqual(result, { focusId: null, selection: state(null, [], null) });
});

test("focus remains separate from selection and no announcement or edit action is returned", () => {
  const result = reconcile({
    previousOrder: objects("a", "b", "c"),
    nextOrder: objects("a", "c"),
    state: state("b", ["a", "b"], "a"),
  });

  assert.equal(result.focusId, "c");
  assert.deepEqual(result.selection, state("c", ["a"], "a"));
  assert.deepEqual(Object.keys(result).sort(), ["focusId", "selection"]);
});

test("malformed or duplicate outline IDs fail closed", () => {
  for (const overrides of [
    { previousOrder: null },
    { nextOrder: [{ id: "a" }, { id: "a" }] },
    { previousOrder: [{ id: "" }] },
    { state: { focusId: "b", selectedIds: "a", anchorId: null } },
  ]) {
    assert.deepEqual(reconcile(overrides), { focusId: null, selection: state(null, [], null) });
  }
});
