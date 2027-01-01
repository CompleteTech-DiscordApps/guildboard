import assert from "node:assert/strict";
import test from "node:test";
import { previewOutlineSelection } from "./outline-selection-invert.mjs";

const state = (focusId = null, selectedIds = [], anchorId = null) => ({ focusId, selectedIds, anchorId });
const objects = (...entries) => entries.map(([id, eligible = true, readable = true, visible = true]) => ({
  id, eligible, readable, visible,
}));
const run = (current, list, type, scope = "v1", viewScope = scope) =>
  previewOutlineSelection(current, list, { type, scope }, { scope: viewScope });

test("select all includes eligible visible items and preserves other readable selection", () => {
  const result = run(state("readable", ["outside", "old", "gone"], "gone"), objects(
    ["a"], ["outside", false], ["old", true, false], ["readable", false], ["b"],
  ), "all");
  assert.equal(result.status, "updated");
  assert.deepEqual(result.state, { focusId: "readable", selectedIds: ["a", "outside", "b"], anchorId: null });
  assert.deepEqual(result.items, [
    { id: "a", eligible: true, selected: true },
    { id: "outside", eligible: false, selected: true },
    { id: "readable", eligible: false, selected: false },
    { id: "b", eligible: true, selected: true },
  ]);
  assert.equal(result.selectedCount, 3);
  assert.equal(result.announcement, "3 objects selected");
});

test("invert toggles only eligible objects and preserves unaffected readable selections", () => {
  const result = run(state("c", ["a", "outside", "gone"], "outside"), objects(
    ["a"], ["b"], ["outside", false], ["gone", true, false], ["c", false],
  ), "invert");
  assert.deepEqual(result.state, { focusId: "c", selectedIds: ["b", "outside"], anchorId: "outside" });
  assert.equal(result.selectedCount, 2);
  assert.equal(result.announcement, "2 objects selected");
});

test("empty eligible result leaves selection intact and announces no false change", () => {
  const result = run(state("a", ["a"], "a"), objects(["a", false], ["b", false]), "invert");
  assert.deepEqual(result.state, state("a", ["a"], "a"));
  assert.equal(result.selectedCount, 1);
  assert.equal(result.announcement, "");
});

test("collapsed and filtered entries do not enter the supplied visible subset", () => {
  const result = run(state("b", ["b"], "b"), objects(["a", true, true, false], ["b"], ["c", true, true, false]), "all");
  assert.deepEqual(result.items, [{ id: "b", eligible: true, selected: true }]);
  assert.deepEqual(result.state, state("b", ["b"], "b"));
  assert.equal(result.announcement, "");
});

test("reversed visible order controls item projection without changing selection identity", () => {
  const result = run(state("b", ["a"], "a"), objects(["c"], ["b"], ["a"]), "all");
  assert.deepEqual(result.state, state("b", ["c", "b", "a"], "a"));
});

test("removed focus and anchor resolve independently while readable selections survive", () => {
  const focusRemoved = run(state("removed-focus", ["a", "b"], "b"), objects(
    ["a", false], ["b", false], ["c"],
  ), "invert");
  assert.deepEqual(focusRemoved.state, state(null, ["a", "b", "c"], "b"));

  const anchorRemoved = run(state("c", ["a", "c"], "removed-anchor"), objects(
    ["a", false], ["c", false], ["d"],
  ), "invert");
  assert.deepEqual(anchorRemoved.state, state("c", ["a", "c", "d"], null));
});

test("repeated inversion returns to the original selection", () => {
  const list = objects(["a"], ["b"], ["c", false]);
  const initial = state("c", ["a", "c"], "c");
  const once = run(initial, list, "invert");
  assert.deepEqual(once.state.selectedIds, ["b", "c"]);
  const twice = run(once.state, list, "invert");
  assert.deepEqual(twice.state, initial);
  assert.equal(twice.announcement, "2 objects selected");
});

test("stale scope cancels the action before it can change selection", () => {
  const result = run(state("a", ["a", "b"], "b"), objects(["a"], ["b"]), "invert", "before-refresh", "after-refresh");
  assert.equal(result.status, "stale");
  assert.deepEqual(result.state, state("a", ["a", "b"], "b"));
  assert.equal(result.announcement, "");
});

test("stale scope still removes objects that are no longer readable", () => {
  const result = run(state("gone", ["a", "gone"], "gone"), objects(["a"], ["gone", true, false]), "all", "old", "new-permissions");
  assert.equal(result.status, "stale");
  assert.deepEqual(result.state, state(null, ["a"], null));
  assert.equal(result.announcement, "");
});

test("duplicate identifiers and malformed entries fail closed", () => {
  const current = state("a", ["a"], "a");
  for (const list of [
    objects(["a"], ["a"]),
    [{ id: "a", eligible: "yes" }],
    [{ id: "a", readable: null }],
  ]) {
    const result = run(current, list, "all");
    assert.equal(result.status, "invalid");
    assert.deepEqual(result.state, state());
    assert.deepEqual(result.items, []);
  }
});

test("unknown action type is rejected without applying a subset", () => {
  const result = previewOutlineSelection(state("a", ["a"], "a"), objects(["a"], ["b"]),
    { type: "delete", scope: "scope" }, { scope: "scope" });
  assert.equal(result.status, "invalid");
  assert.deepEqual(result.state, state("a", ["a"], "a"));
  assert.equal(result.announcement, "");
});
