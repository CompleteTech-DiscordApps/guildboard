import assert from "node:assert/strict";
import test from "node:test";
import { projectBranchSelection } from "./outline-branch-selection.mjs";

const tree = (...nodes) => nodes.map(([id, parentId = null, collapsed = false]) => ({ id, parentId, collapsed }));
const input = (boardId, authorizedIds, nodes, state = {}, action = null) =>
  projectBranchSelection({ boardId, authorizedIds, tree: nodes, state, action });
const selected = (focusId, selectedIds, collapsedIds = [], boardId = "board-a") => ({ boardId, focusId, selectedIds, collapsedIds });

test("fold preserves selected descendants while projecting a reachable focus and accurate counts", () => {
  const result = input("board-a", ["root", "a", "b", "leaf"], tree(
    ["root"], ["a", "root"], ["b", "root"], ["leaf", "a"],
  ), selected("leaf", ["leaf", "b"]), { type: "collapse", id: "a" });
  assert.equal(result.status, "updated");
  assert.deepEqual(result.state, selected("a", ["leaf", "b"], ["a"]));
  assert.deepEqual(result.visibleIds, ["root", "a", "b"]);
  assert.deepEqual(result.hiddenSelectedIds, ["leaf"]);
  assert.equal(result.selectedCount, 2);
  assert.equal(result.visibleSelectedCount, 1);
  assert.match(result.announcement, /2 objects selected/);
  assert.doesNotMatch(result.announcement, /leaf/);
});

test("nested folds preserve hidden selections and expansion restores only authorized IDs", () => {
  const folded = input("board-a", ["r", "a", "b", "x", "y"], tree(
    ["r"], ["a", "r"], ["b", "a"], ["x", "b"], ["y", "r"],
  ), selected("x", ["x", "y"]), { type: "collapse", id: "a" });
  const nested = input("board-a", ["r", "a", "b", "x", "y"], tree(
    ["r"], ["a", "r", true], ["b", "a"], ["x", "b"], ["y", "r"],
  ), folded.state, { type: "collapse", id: "r" });
  assert.deepEqual(nested.visibleIds, ["r"]);
  const expanded = input("board-a", ["r", "a", "b", "y"], tree(
    ["r"], ["a", "r", true], ["b", "a"], ["x", "b"], ["y", "r"],
  ), nested.state, { type: "expand", id: "r" });
  assert.deepEqual(expanded.visibleIds, ["r", "a", "y"]);
  assert.deepEqual(expanded.state.selectedIds, ["y"]);
  assert.deepEqual(expanded.hiddenSelectedIds, []);
});

test("reorder changes visible tree order without changing selected identity", () => {
  const result = input("board-a", ["r", "a", "b"], tree(["r"], ["b", "r"], ["a", "r"]),
    selected("a", ["a", "b"]));
  assert.deepEqual(result.visibleIds, ["r", "b", "a"]);
  assert.deepEqual(result.state.selectedIds, ["a", "b"]);
});

test("removed ancestor and descendants are pruned while focus moves to a surviving reachable item", () => {
  const result = input("board-a", ["r", "b", "z"], tree(["r"], ["b", "r"], ["z"]),
    selected("gone", ["gone", "b"]));
  assert.deepEqual(result.state, selected("b", ["b"]));
});

test("revoked visibility removes selection and does not announce concealed names", () => {
  const result = input("board-a", ["r", "ok"], tree(["r"], ["ok", "r"]), selected("secret", ["secret", "ok"]));
  assert.deepEqual(result.state.selectedIds, ["ok"]);
  assert.doesNotMatch(result.announcement, /secret/);
});

test("repeated expansion is idempotent and leaves only still-present selections", () => {
  const nodes = tree(["r"], ["a", "r"], ["x", "a"]);
  const once = input("board-a", ["r", "a", "x"], nodes, selected("a", ["x"], ["a"]), { type: "expand", id: "a" });
  const twice = input("board-a", ["r", "a", "x"], nodes, once.state, { type: "expand", id: "a" });
  assert.deepEqual(twice.state, once.state);
  assert.equal(twice.announcement, "");
});

test("boards are isolated and a board mismatch resets the projection", () => {
  const result = input("board-b", ["r", "x"], tree(["r"], ["x", "r"]),
    { boardId: "board-a", ...selected("x", ["x"], ["r"]) });
  assert.deepEqual(result.state, selected(null, [], [], "board-b"));
  assert.equal(result.status, "reset");
});

test("invalid trees and actions fail closed without mutating selection", () => {
  for (const nodes of [tree(["r"], ["x", "missing"]), tree(["r"], ["r"])]) {
    const result = input("board-a", ["r", "x"], nodes, selected("x", ["x"]));
    assert.equal(result.status, "invalid");
    assert.deepEqual(result.state, selected(null, []));
  }
  const badAction = input("board-a", ["r", "x"], tree(["r"], ["x", "r"]), selected("x", ["x"]), { type: "collapse", id: "x" });
  assert.equal(badAction.status, "invalid");
  assert.deepEqual(badAction.state.selectedIds, ["x"]);
});
