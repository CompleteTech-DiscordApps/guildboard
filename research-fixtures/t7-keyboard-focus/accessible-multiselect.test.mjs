import assert from "node:assert/strict";
import test from "node:test";
import { updateAccessibleSelection } from "./accessible-multiselect.mjs";

const items = (...ids) => ids.map((id) => ({ id }));
const visible = (...ids) => ids.map((id) => ({ id, visible: true }));
const hidden = (id) => ({ id, visible: false });
const state = (focusId = null, selectedIds = [], anchorId = null) => ({ focusId, selectedIds, anchorId });
const act = (current, objects, action) => updateAccessibleSelection(current, objects, action);

function expectState(result, focusId, selectedIds, anchorId) {
  assert.deepEqual(result.state, { focusId, selectedIds, anchorId });
  assert.equal(result.selectedCount, selectedIds.length);
  assert.deepEqual(result.selectedStates, Object.fromEntries(objectsIds(result).map((id) => [id, selectedIds.includes(id)])));
}

function objectsIds(result) {
  return result.items.map(({ id }) => id);
}

test("focus, selected objects, and range anchor remain separate", () => {
  const result = act(state(), items("a", "b", "c"), { type: "focus", id: "b" });
  expectState(result, "b", [], null);
  assert.equal(result.announcement, "");
});

test("extends forward, then reverses from the unchanged anchor", () => {
  const first = act(state("b", ["b"], "b"), items("a", "b", "c", "d"), { type: "extend", id: "d" });
  expectState(first, "d", ["b", "c", "d"], "b");
  const reversed = act(first.state, items("a", "b", "c", "d"), { type: "extend", id: "a" });
  expectState(reversed, "a", ["a", "b"], "b");
  assert.equal(reversed.announcement, "2 objects selected");
});

test("repeated extension beyond an endpoint tracks the anchor, not the previous focus", () => {
  const initial = state("c", ["c"], "c");
  const out = act(initial, items("a", "b", "c", "d", "e"), { type: "extend", id: "e" });
  const past = act(out.state, items("a", "b", "c", "d", "e"), { type: "extend", id: "a" });
  expectState(past, "a", ["a", "b", "c"], "c");
});

test("toggle preserves a noncontiguous selection and establishes the range anchor", () => {
  const result = act(state("b", ["a", "c"], "a"), items("a", "b", "c", "d"), { type: "toggle", id: "d" });
  expectState(result, "d", ["a", "c", "d"], "d");
  assert.equal(result.announcement, "3 objects selected");
  const removed = act(result.state, items("a", "b", "c", "d"), { type: "toggle", id: "c" });
  expectState(removed, "c", ["a", "d"], "c");
});

test("collapse selects exactly one visible object", () => {
  const result = act(state("c", ["a", "c"], "a"), items("a", "b", "c"), { type: "collapse", id: "b" });
  expectState(result, "b", ["b"], "b");
  assert.equal(result.announcement, "1 object selected");
});

test("reordering keeps focused and selected identity while range uses current list order", () => {
  const result = act(state("b", ["b"], "b"), items("d", "c", "b", "a"), { type: "extend", id: "d" });
  expectState(result, "d", ["d", "c", "b"], "b");
});

test("reconciles removed and hidden objects before deriving count or announcement", () => {
  const result = act(state("c", ["a", "b", "c"], "a"), [hidden("a"), { id: "b" }, { id: "c" }, { id: "d" }], { type: "toggle", id: "d" });
  expectState(result, "d", ["b", "c", "d"], "d");
  assert.equal(result.announcement, "3 objects selected");
});

test("removed anchor is cleared before a new range is extended", () => {
  const result = act(state("b", ["a", "b"], "a"), items("b", "c", "d"), { type: "extend", id: "d" });
  expectState(result, "d", ["b", "c", "d"], "b");
});

test("empty lists clear focus, selection, and anchor before announcing zero", () => {
  const result = act(state("a", ["a"], "a"), [], { type: "focus", id: "a" });
  expectState(result, null, [], null);
  assert.equal(result.announcement, "0 objects selected");
});

test("invalid lists clear the projection and invalid actions preserve valid state", () => {
  const current = state("a", ["a"], "a");
  for (const objects of [
    [{ id: "a" }, { id: "a" }],
    [{ id: "a", visible: "yes" }],
  ]) {
    const result = act(current, objects, { type: "toggle", id: "a" });
    expectState(result, null, [], null);
    assert.equal(result.status, "invalid");
  }
  for (const action of [{ type: "unknown", id: "a" }, { type: "toggle", id: "missing" }]) {
    const result = act(current, items("a"), action);
    expectState(result, "a", ["a"], "a");
    assert.equal(result.status, "invalid");
    assert.equal(result.announcement, "");
  }
});
