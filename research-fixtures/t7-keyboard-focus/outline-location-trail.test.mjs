import assert from "node:assert/strict";
import test from "node:test";
import { createOutlineLocationTrail, transitionOutlineLocationTrail } from "./outline-location-trail.mjs";

const row = (id, label, parentId = null, options = {}) => ({
  id, label, parentId, boardId: "board-a", readable: true, ...options,
});
const make = (rows, focusedObjectId = "focus", options = {}) =>
  createOutlineLocationTrail({ boardId: "board-a", rows, focusedObjectId, ...options });
const move = (state, rows, type) => transitionOutlineLocationTrail(state, rows, { type });

test("resolves duplicate group labels by stable row identity and refreshes renamed labels", () => {
  const rows = [
    row("root-a", "Group"), row("root-b", "Group"),
    row("middle", "Old section", "root-a"), row("focus", "Focused item", "middle"),
  ];
  const state = make(rows);
  assert.equal(state.status, "ready");
  assert.deepEqual(state.path.map(({ id, label }) => [id, label]), [
    ["root-a", "Group"], ["middle", "Old section"], ["focus", "Focused item"],
  ]);
  const renamed = rows.map((item) => item.id === "middle" ? { ...item, label: "Renamed section" } : item);
  const fresh = move(state, renamed, "next");
  assert.equal(fresh.path[1].label, "Renamed section");
  assert.equal(fresh.path.some((item) => item.id === "root-b"), false);
});

test("compresses a deep path and offers keyboard travel to every ancestor and back to origin", () => {
  const rows = [row("root", "Root"), row("a", "Alpha", "root"), row("b", "Beta", "a"), row("c", "Gamma", "b"), row("focus", "Current", "c")];
  let state = make(rows, "focus", { maxVisible: 3 });
  assert.deepEqual(state.visible.map((item) => item.label), ["Root", "Show middle", "Current"]);
  state = move(state, rows, "expand");
  assert.equal(state.expanded, true);
  assert.deepEqual(state.visible.map((item) => item.label), ["Root", "Alpha", "Beta", "Gamma", "Current"]);
  state = move(state, rows, "previous");
  assert.equal(state.activeId, "c");
  state = move(state, rows, "previous");
  assert.equal(state.activeId, "b");
  state = move(state, rows, "origin");
  assert.equal(state.activeId, "focus");
});

test("navigation and collapse keep the active row visible with a visible-list index", () => {
  const rows = [row("root", "Root"), row("a", "Alpha", "root"), row("b", "Beta", "a"), row("c", "Gamma", "b"), row("focus", "Current", "c")];
  const activeIsVisible = (state, id, index) => {
    assert.equal(state.activeId, id);
    assert.equal(state.activeIndex, index);
    assert.equal(state.visible[state.activeIndex].id, id);
  };
  let state = make(rows, "focus", { maxVisible: 3 });
  activeIsVisible(state, "focus", 2);
  state = move(state, rows, "previous");
  assert.equal(state.expanded, true);
  activeIsVisible(state, "c", 3);
  state = move(state, rows, "previous");
  state = move(state, rows, "collapse");
  assert.equal(state.expanded, true);
  activeIsVisible(state, "b", 2);
  state = move(move(state, rows, "previous"), rows, "previous");
  state = move(state, rows, "collapse");
  assert.equal(state.expanded, false);
  activeIsVisible(state, "root", 0);
  state = move(state, rows, "next");
  assert.equal(state.expanded, true);
  activeIsVisible(state, "a", 1);
  state = move(state, rows, "origin");
  state = move(state, rows, "collapse");
  assert.equal(state.expanded, false);
  activeIsVisible(state, "focus", 2);
});

test("refresh expands when reparenting hides the active row", () => {
  const rows = [row("root", "Root"), row("a", "Alpha", "root"), row("focus", "Current", "a")];
  let state = move(make(rows, "focus", { maxVisible: 3 }), rows, "previous");
  const changed = [row("root", "Root"), row("new", "New", "root"), row("a", "Alpha", "new"), row("focus", "Current", "a")];
  state = move(state, changed, "collapse");
  assert.equal(state.expanded, true);
  assert.equal(state.visible[state.activeIndex].id, "a");
});

test("re-resolves a reparented expanded trail and keeps the focused identity active", () => {
  const original = [row("old-root", "Old root"), row("new-root", "New root"), row("middle", "Middle", "old-root"), row("focus", "Focused", "middle")];
  const expanded = move(make(original), original, "expand");
  const changed = [row("old-root", "Old root"), row("new-root", "New root"), row("middle", "Middle", "new-root"), row("focus", "Focused", "middle")];
  const updated = move(expanded, changed, "previous");
  assert.deepEqual(updated.path.map((item) => item.id), ["new-root", "middle", "focus"]);
  assert.equal(updated.activeId, "middle");
  assert.equal(updated.expanded, true);
});

test("missing, unreadable and cyclic ancestors make the complete trail unavailable without leaking IDs or labels", () => {
  for (const rows of [
    [row("focus", "Visible focus", "missing-secret-id")],
    [row("root", "Private stale label"), row("focus", "Visible focus", "root", { readable: false })],
    [row("root", "Root", "focus"), row("focus", "Focus", "root")],
  ]) {
    const result = make(rows);
    assert.equal(result.status, "unavailable");
    assert.equal(JSON.stringify(result).includes("missing-secret-id"), false);
    assert.equal(JSON.stringify(result).includes("Private stale label"), false);
  }
});

test("loss of read access withdraws an already expanded trail", () => {
  const rows = [row("root", "Root"), row("focus", "Focused", "root")];
  const expanded = move(make(rows), rows, "expand");
  const withdrawn = move(expanded, [row("root", "Root"), row("focus", "Focused", "root", { readable: false })], "next");
  assert.deepEqual(withdrawn, { status: "unavailable", reason: "invalid-observations" });
  assert.equal(JSON.stringify(withdrawn).includes("Focused"), false);
});

test("board scope prevents cross-board ancestor resolution and same-ID leakage", () => {
  const rows = [
    row("root", "Other board secret", null, { boardId: "board-b" }),
    row("focus", "Focused", "root"),
  ];
  const result = make(rows);
  assert.deepEqual(result, { status: "unavailable", reason: "ancestor-unavailable" });
  assert.equal(JSON.stringify(result).includes("Other board secret"), false);
});

test("rejects malformed observations and invalid transitions", () => {
  assert.deepEqual(make([row("focus", "Focus"), row("focus", "Duplicate")]), {
    status: "unavailable", reason: "invalid-observations",
  });
  const rows = [row("focus", "Focus")];
  assert.deepEqual(move(make(rows), rows, "sideways"), { status: "unavailable", reason: "invalid-action" });
});
