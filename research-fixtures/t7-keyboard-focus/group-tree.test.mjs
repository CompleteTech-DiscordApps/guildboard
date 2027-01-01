import assert from "node:assert/strict";
import test from "node:test";
import { createGroupTree } from "./group-tree.mjs";

const groups = {
  outer: { id: "outer", name: "Planning" },
  inner: { id: "inner", name: "Planning" },
  other: { id: "other", name: "Archive" },
};
const item = (id, name, groupPath = []) => ({ id, name, groupPath, authorized: true });
const initialRecords = [
  item("a", "Alpha", [groups.outer]),
  item("b", "Beta", [groups.outer, groups.inner]),
  item("c", "Gamma", [groups.other]),
];

function make(records = initialRecords, options = {}) {
  return createGroupTree({
    boardId: "board-one",
    records,
    displayOrder: options.displayOrder ?? records.map(({ id }) => id),
    access: options.access ?? "editor",
    previous: options.previous,
    expandedGroupIds: options.expandedGroupIds,
    focusedId: options.focusedId,
  });
}

function row(view, id) {
  const found = view.rows.find((entry) => entry.id === id);
  assert.ok(found, `row ${id} exists`);
  return found;
}

test("flattens supplied paths with levels, expansion, sibling positions, and one focus target", () => {
  const view = make();
  assert.deepEqual(view.rows.map(({ id }) => id), ["group:outer", "a", "group:inner", "b", "group:other", "c"]);
  assert.deepEqual(view.rows.map(({ id, level, position, expanded }) => ({ id, level, position, expanded })), [
    { id: "group:outer", level: 1, position: 1, expanded: true },
    { id: "a", level: 2, position: 1, expanded: undefined },
    { id: "group:inner", level: 2, position: 2, expanded: true },
    { id: "b", level: 3, position: 1, expanded: undefined },
    { id: "group:other", level: 1, position: 2, expanded: true },
    { id: "c", level: 2, position: 1, expanded: undefined },
  ]);
  assert.equal(view.focusId, "a");
  assert.equal(view.rows.filter(({ focused }) => focused).length, 1);
});

test("opening and closing a group changes visible descendants and keeps focus valid", () => {
  let view = make();
  view = view.setExpanded("outer", false);
  assert.deepEqual(view.rows.map(({ id }) => id), ["group:outer", "group:other", "c"]);
  view = view.setExpanded("outer", true);
  assert.deepEqual(view.rows.map(({ id }) => id), ["group:outer", "a", "group:inner", "b", "group:other", "c"]);
});

test("moves from object to parent and from group to first child", () => {
  let view = make();
  view = view.focus("b").moveToParent();
  assert.equal(view.focusId, "inner");
  view = view.moveToChild();
  assert.equal(view.focusId, "b");
  view = view.focus("outer").moveToChild();
  assert.equal(view.focusId, "a");
});

test("preserves object focus by stable ID when display order changes", () => {
  const prior = make().focus("b");
  const reordered = make(initialRecords, { displayOrder: ["c", "b", "a"], previous: prior });
  assert.equal(reordered.focusId, "b");
  assert.equal(row(reordered, "b").position, 1);
  assert.deepEqual(reordered.rows.map(({ id }) => id), ["group:other", "c", "group:outer", "group:inner", "b", "a"]);
});

test("collapsing an ancestor of the focused descendant focuses that group", () => {
  const view = make().focus("b").setExpanded("outer", false);
  assert.equal(view.focusId, "outer");
  assert.equal(view.rows.filter(({ focused }) => focused).length, 1);
});

test("removing the final child removes its now-empty group and chooses a surviving focus", () => {
  const prior = make([item("solo", "Private?", [groups.inner])]).focus("solo");
  const after = make([], { previous: prior, displayOrder: [] });
  assert.deepEqual(after.rows, []);
  assert.equal(after.focusId, null);
});

test("rejects conflicting paths for one group ID and conflicting object identities", () => {
  assert.throws(() => make([
    item("x", "One", [groups.outer]),
    item("y", "Two", [{ id: "outer", name: "Different" }]),
  ]), /conflicting group path/);
  assert.throws(() => make([item("x", "One"), item("x", "Two")]), /duplicate object ID/);
});

test("repeated names stay distinct by stable IDs", () => {
  const view = make();
  assert.equal(row(view, "group:outer").name, "Planning");
  assert.equal(row(view, "group:inner").name, "Planning");
  assert.notEqual(row(view, "group:outer").id, row(view, "group:inner").id);
});

test("group and object identities with the same ID keep focus and parent navigation distinct", () => {
  const shared = { id: "same", name: "Shared group" };
  const view = make([item("same", "Same object", [shared])]);
  assert.equal(view.rows.filter(({ focused }) => focused).length, 1);
  assert.equal(view.focusId, "same");
  assert.equal(view.focusKind, "object");
  const parent = view.moveToParent();
  assert.equal(parent.focusId, "same");
  assert.equal(parent.focusKind, "group");
  assert.equal(parent.rows.filter(({ focused }) => focused).length, 1);
  assert.equal(parent.rows.find(({ kind }) => kind === "group").focused, true);
  assert.equal(parent.moveToChild().focusKind, "object");
});

test("view-only access keeps the outline navigable without implying edit authority", () => {
  const view = make(initialRecords, { access: "viewer" });
  assert.equal(view.focusId, "a");
  const collapsed = view.setExpanded("outer", false);
  assert.deepEqual(collapsed.rows.map(({ id }) => id), ["group:outer", "group:other", "c"]);
  assert.equal(collapsed.access, "viewer");
  assert.equal(collapsed.moveToChild().focusId, "a");
});

test("a board change resets prior expansion and focus state", () => {
  const prior = make().focus("b").setExpanded("outer", false);
  const changed = createGroupTree({
    boardId: "board-two",
    records: initialRecords,
    displayOrder: ["a", "b", "c"],
    access: "editor",
    previous: prior,
  });
  assert.equal(changed.focusId, "a");
  assert.equal(row(changed, "group:outer").expanded, true);
});

test("deleted or unauthorized labels cannot enter the view model", () => {
  const view = make([
    item("live", "Visible", [groups.outer]),
    { ...item("gone", "Deleted label", [groups.outer]), deleted: true },
    { ...item("private", "unauthorized label", [groups.outer]), authorized: false },
    { id: "unmarked", name: "Unmarked label", groupPath: [groups.outer] },
    { ...item("malformed-delete", "Malformed delete label", [groups.outer]), deleted: "yes" },
  ], { displayOrder: ["live"] });
  assert.equal(JSON.stringify(view).includes("Deleted label"), false);
  assert.equal(JSON.stringify(view).includes("unauthorized"), false);
  assert.equal(JSON.stringify(view).includes("Unmarked label"), false);
  assert.equal(JSON.stringify(view).includes("Malformed delete label"), false);
});
