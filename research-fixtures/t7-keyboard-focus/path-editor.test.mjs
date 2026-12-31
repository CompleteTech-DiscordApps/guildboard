import assert from "node:assert/strict";
import test from "node:test";
import { createPathEditor } from "./path-editor.mjs";

const path = (overrides = {}) => ({
  id: "path-a",
  type: "line",
  x: 10,
  y: 20,
  width: 20,
  height: 10,
  angle: 0,
  points: [{ x: 0, y: 0 }, { x: 20, y: 10 }],
  startBinding: null,
  endBinding: null,
  ...overrides,
});

const moveDraft = (editor, index, x, y) => editor.preview({ kind: "move", index, point: { x, y } });

test("selects the first and last numbered vertices and reports position and count", () => {
  const editor = createPathEditor({ element: path() });
  assert.deepEqual(editor.getState().point, { x: 10, y: 20 });
  assert.equal(editor.getState().pointCount, 2);
  assert.equal(editor.select(1).selectedIndex, 1);
  assert.deepEqual(editor.getState().point, { x: 30, y: 30 });
  assert.equal(editor.select(2).validation.code, "index-out-of-range");
  assert.equal(editor.getState().selectedIndex, 1);
});

test("previews a move without changing the path until apply", () => {
  const original = path();
  const editor = createPathEditor({ element: original });
  const result = moveDraft(editor, 0, 5, 7);
  assert.equal(result.status, "previewed");
  assert.deepEqual(editor.getState().point, { x: 5, y: 7 });
  assert.deepEqual(original.points, [{ x: 0, y: 0 }, { x: 20, y: 10 }]);
  assert.equal(editor.getState().pointCount, 2);
  assert.equal(editor.applyDraft().status, "applied");
  assert.deepEqual(editor.getState().point, { x: 5, y: 7 });
});

test("insertion and removal keep predictable selected vertex and focus", () => {
  const editor = createPathEditor({ element: path({ points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 10 }] }) });
  editor.select(1);
  assert.equal(editor.preview({ kind: "insert", index: 1, point: { x: 5, y: 5 } }).status, "previewed");
  assert.equal(editor.applyDraft().status, "applied");
  assert.equal(editor.getState().pointCount, 4);
  assert.equal(editor.getState().selectedIndex, 1);
  assert.equal(editor.getState().focusTarget, "point-control");
  assert.deepEqual(editor.getState().point, { x: 5, y: 5 });

  assert.equal(editor.preview({ kind: "remove", index: 1 }).status, "previewed");
  assert.equal(editor.applyDraft().status, "applied");
  assert.equal(editor.getState().pointCount, 3);
  assert.equal(editor.getState().selectedIndex, 1);
  assert.equal(editor.getState().focusTarget, "point-control");
});

test("refuses removal at minimum length with feedback and retained focus", () => {
  const editor = createPathEditor({ element: path() });
  editor.select(1);
  const result = editor.preview({ kind: "remove", index: 1 });
  assert.equal(result.status, "rejected");
  assert.equal(result.validation.code, "too-few-points");
  assert.match(result.validation.message, /at least two/i);
  assert.equal(editor.getState().selectedIndex, 1);
  assert.equal(editor.getState().focusTarget, "point-control");
  assert.equal(editor.getState().pointCount, 2);
});

test("uses path anchor geometry for rotated paths", () => {
  const editor = createPathEditor({ element: path({ x: 40, y: 30, width: 20, height: 10, angle: Math.PI / 2 }) });
  assert.deepEqual(editor.getState().point, { x: 55, y: 25 });
  const result = moveDraft(editor, 0, 9, 11);
  assert.equal(result.status, "previewed");
  assert.ok(Math.abs(editor.getState().point.x - 9) < 1e-9);
  assert.ok(Math.abs(editor.getState().point.y - 11) < 1e-9);
  assert.equal(editor.getState().pointCount, 2);
});

test("cancel discards a preview and preserves selected point focus", () => {
  const editor = createPathEditor({ element: path() });
  editor.select(1);
  moveDraft(editor, 1, 99, 88);
  assert.equal(editor.cancel().status, "cancelled");
  assert.deepEqual(editor.getState().point, { x: 30, y: 30 });
  assert.equal(editor.getState().selectedIndex, 1);
  assert.equal(editor.getState().focusTarget, "point-control");
  assert.equal(editor.getState().draft, null);
});

test("path replacement makes an old draft stale and does not replace the new path", () => {
  const editor = createPathEditor({ element: path() });
  moveDraft(editor, 0, 99, 99);
  editor.replacePath(path({ id: "path-b", points: [{ x: 3, y: 4 }, { x: 12, y: 8 }, { x: 30, y: 2 }] }));
  assert.equal(editor.applyDraft().status, "rejected");
  assert.equal(editor.getState().validation.code, "stale-draft");
  assert.equal(editor.getState().pointCount, 3);
  assert.deepEqual(editor.getState().point, { x: 13, y: 24 });
  assert.equal(editor.getState().focusTarget, "point-control");
});

test("read-only users can inspect points but all edits are unavailable", () => {
  const editor = createPathEditor({ element: path(), canWrite: false });
  assert.deepEqual(editor.getState().point, { x: 10, y: 20 });
  assert.equal(editor.getState().pointCount, 2);
  assert.deepEqual(editor.getState().unavailableActions, ["move", "insert", "remove"]);
  assert.equal(moveDraft(editor, 0, 1, 2).validation.code, "read-only");
  assert.deepEqual(editor.getState().point, { x: 10, y: 20 });
  assert.equal(editor.getState().focusTarget, "point-control");
});

test("unsupported geometry exposes unavailable actions and validation", () => {
  const editor = createPathEditor({ element: path({ type: "arrow", startBinding: { elementId: "bound" } }) });
  assert.deepEqual(editor.getState().unavailableActions, ["move", "insert", "remove"]);
  assert.equal(editor.getState().validation.code, "bindings-unsupported");
  assert.equal(editor.getState().pointCount, 2);
});

test("read loss clears coordinates, selection, draft, and edit feedback", () => {
  const editor = createPathEditor({ element: path() });
  moveDraft(editor, 0, 7, 8);
  assert.equal(editor.setReadable(false).status, "cleared");
  assert.equal(editor.getState().point, null);
  assert.equal(editor.getState().pointCount, null);
  assert.equal(editor.getState().selectedIndex, null);
  assert.equal(editor.getState().draft, null);
  assert.equal(editor.getState().focusTarget, null);
  assert.deepEqual(editor.getState().unavailableActions, ["move", "insert", "remove"]);
});
