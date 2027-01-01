import assert from "node:assert/strict";
import test from "node:test";
import {
  confirmMounted,
  createWindowedOutline,
  describeOutlineWindow,
  moveOutline,
  replaceOutline,
} from "./windowed-outline.mjs";

const create = (overrides = {}) => createWindowedOutline({
  ids: ["a", "b", "c", "d", "e", "f", "g"],
  capacity: 3,
  focusId: "b",
  sceneId: "scene-1",
  ...overrides,
});

test("derives a bounded slice with absolute positions and total size", () => {
  const state = create({ focusId: "d" });
  assert.deepEqual(describeOutlineWindow(state), {
    ids: ["c", "d", "e"],
    positions: [
      { id: "c", position: 3 },
      { id: "d", position: 4 },
      { id: "e", position: 5 },
    ],
    total: 7,
    start: 2,
    end: 5,
    focusId: "d",
  });
  assert.equal(describeOutlineWindow(state).ids.length <= state.capacity, true);
});

test("page moves and endpoint jumps request focus only after target mount confirmation", () => {
  const first = create({ focusId: "a" });
  const page = moveOutline(first, "next");
  assert.equal(page.request.id, "d");
  assert.equal(page.focusId, "a");
  assert.equal(confirmMounted(page, page.request).focusId, "d");

  const last = moveOutline(first, "last");
  assert.equal(last.request.id, "g");
  assert.equal(describeOutlineWindow(last).ids.at(-1), "g");
  const confirmedLast = confirmMounted(last, last.request);
  const previousPage = moveOutline(confirmedLast, "previous");
  assert.equal(previousPage.request.id, "d");
  const firstJump = moveOutline(confirmedLast, "first");
  assert.equal(firstJump.request.id, "a");
});

test("shrinking capacity keeps the focused item visible and bounds the window", () => {
  const resized = replaceOutline(create({ focusId: "f" }), {
    ids: ["a", "b", "c", "d", "e", "f", "g"],
    capacity: 2,
    sceneId: "scene-1",
  });
  const view = describeOutlineWindow(resized);
  assert.deepEqual(view.ids, ["e", "f"]);
  assert.equal(view.focusId, "f");
  assert.equal(view.total, 7);
  assert.ok(view.ids.length <= 2);
});

test("insertion above focus preserves the focused ID and updates its absolute position", () => {
  const inserted = replaceOutline(create({ focusId: "d" }), {
    ids: ["new", "a", "b", "c", "d", "e", "f", "g"],
    capacity: 3,
    sceneId: "scene-1",
  });
  const view = describeOutlineWindow(inserted);
  assert.equal(view.focusId, "d");
  assert.equal(view.positions.find(({ id }) => id === "d").position, 5);
  assert.equal(inserted.pendingFocus, null);
});

test("deleting the last focused row moves focus to the new last row", () => {
  const deleted = replaceOutline(create({ focusId: "g" }), {
    ids: ["a", "b", "c", "d", "e", "f"],
    capacity: 3,
    sceneId: "scene-1",
  });
  assert.equal(deleted.focusId, "f");
  assert.deepEqual(describeOutlineWindow(deleted).ids, ["d", "e", "f"]);
});

test("deleting focus with an insertion above it chooses the nearest surviving successor", () => {
  const state = create({ ids: ["a", "b", "c"], focusId: "a" });
  const updated = replaceOutline(state, {
    ids: ["x", "b", "c"],
    capacity: 3,
    sceneId: "scene-1",
  });
  assert.equal(updated.focusId, "b");
});

test("deleting the first row follows old order, not the row now at its index", () => {
  const state = create({ ids: ["a", "b", "c", "d"], focusId: "b" });
  const updated = replaceOutline(state, {
    ids: ["x", "a", "c", "d"],
    capacity: 3,
    sceneId: "scene-1",
  });
  assert.equal(updated.focusId, "c");
});

test("empty results have no focus, positions, or pending request", () => {
  const empty = replaceOutline(create(), { ids: [], capacity: 4, sceneId: "scene-1" });
  assert.equal(empty.focusId, null);
  assert.deepEqual(describeOutlineWindow(empty), {
    ids: [], positions: [], total: 0, start: 0, end: 0, focusId: null,
  });
  assert.equal(moveOutline(empty, "last").request, null);
});

test("loss of access clears protected IDs and focus", () => {
  const denied = replaceOutline(create(), { authorized: false, sceneId: "scene-1", capacity: 3 });
  assert.deepEqual(denied.ids, []);
  assert.equal(denied.focusId, null);
  assert.equal(denied.pendingFocus, null);
  assert.deepEqual(describeOutlineWindow(denied), {
    ids: [], positions: [], total: 0, start: 0, end: 0, focusId: null,
  });
});

test("a newer movement makes an earlier mount confirmation obsolete", () => {
  const first = moveOutline(create({ focusId: "a" }), "next");
  const second = moveOutline(first, "last");
  assert.equal(first.request.id, "d");
  assert.equal(second.request.id, "g");
  const unchanged = confirmMounted(second, first.request);
  assert.equal(unchanged.focusId, "a");
  assert.equal(unchanged.pendingFocus.id, "g");
  assert.equal(confirmMounted(unchanged, second.request).focusId, "g");
});

test("scene replacement invalidates a pending confirmation, even for a repeated ID", () => {
  const pending = moveOutline(create({ focusId: "a" }), "next");
  const replacement = replaceOutline(pending, {
    ids: ["a", "d", "x"],
    capacity: 2,
    sceneId: "scene-2",
  });
  assert.equal(replacement.focusId, "a");
  assert.equal(replacement.pendingFocus, null);
  assert.equal(confirmMounted(replacement, pending.request), replacement);
});

test("stale, mismatched, and unmounted confirmations do not change focus", () => {
  const pending = moveOutline(create({ focusId: "a" }), "next");
  assert.equal(confirmMounted(pending, { ...pending.request, id: "e" }), pending);
  assert.equal(confirmMounted(pending, { ...pending.request, sequence: 0 }), pending);
  assert.equal(confirmMounted(pending, null), pending);
});

test("invalid IDs or capacities fail closed without widening the mounted window", () => {
  for (const value of [
    { ids: ["a", "a"], capacity: 2, sceneId: "scene-1" },
    { ids: ["a", ""], capacity: 2, sceneId: "scene-1" },
    { ids: ["a"], capacity: 0, sceneId: "scene-1" },
    { ids: ["a"], capacity: 1.5, sceneId: "scene-1" },
  ]) {
    const state = createWindowedOutline(value);
    assert.deepEqual(state.ids, []);
    assert.equal(state.focusId, null);
    assert.deepEqual(describeOutlineWindow(state).ids, []);
  }
});

test("navigation does not mutate its source snapshot", () => {
  const state = create({ ids: Object.freeze(["a", "b", "c", "d"]), focusId: "b" });
  const before = structuredClone(state);
  moveOutline(state, "next");
  replaceOutline(state, { ids: ["new", "a", "b"], capacity: 1, sceneId: "scene-1" });
  assert.deepEqual(state, before);
});
