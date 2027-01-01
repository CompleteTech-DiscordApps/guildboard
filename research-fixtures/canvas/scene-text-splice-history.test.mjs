import test from "node:test";
import assert from "node:assert/strict";
import { createTextSpliceHistory } from "./scene-text-splice-history.mjs";

const draft = (text, selectionStart, selectionEnd, extra = {}) => ({
  text,
  selectionStart,
  selectionEnd,
  ...extra,
});

const history = (options = {}) =>
  createTextSpliceHistory({ maxEntries: 16, maxRetainedText: 256, ...options });

test("undo restores the exact removed occurrence and original directed selection", () => {
  const original = draft("same / same", 11, 7, { id: "label-1", color: "blue" });
  const sourceBefore = structuredClone(original);
  const h = history();
  const edit = h.replace(original, "word");

  assert.equal(edit.ok, true);
  assert.deepEqual(edit.draft, draft("same / word", 11, 11, { id: "label-1", color: "blue" }));
  assert.deepEqual(original, sourceBefore);
  assert.notEqual(edit.draft, original);

  const undone = h.undo(edit.draft);
  assert.equal(undone.ok, true);
  assert.deepEqual(undone.draft, original);
  assert.deepEqual(original, sourceBefore);
});

test("uses UTF-16 offsets without splitting emoji and restores the previous selection", () => {
  const original = draft("A😀B", 3, 1);
  const h = history();
  const edit = h.replace(original, "🙂\nX");

  assert.equal(edit.ok, true);
  assert.equal(edit.draft.text, "A🙂\nXB");
  assert.equal(edit.draft.selectionStart, 5);
  assert.equal(edit.draft.selectionEnd, 5);
  const undone = h.undo(edit.draft);
  assert.equal(undone.ok, true);
  assert.deepEqual(undone.draft, original);
});

test("replays multiline replacements exactly", () => {
  const original = draft("top\nbottom", 4, 10);
  const h = history();
  const edit = h.replace(original, "middle\nline");

  assert.equal(edit.ok, true);
  assert.equal(edit.draft.text, "top\nmiddle\nline");
  assert.deepEqual(h.undo(edit.draft).draft, original);
});

test("refuses undo against an externally replaced draft, even with matching text", () => {
  const original = draft("ababa", 3, 1, { id: "source" });
  const h = history();
  const edit = h.replace(original, "X");
  assert.equal(edit.ok, true);

  const foreign = draft(edit.draft.text, edit.draft.selectionStart, edit.draft.selectionEnd, { id: "other" });
  const refused = h.undo(foreign);
  assert.equal(refused.ok, false);
  assert.equal(refused.error, "DRAFT_MISMATCH");
  assert.deepEqual(refused.draft, foreign);
  assert.deepEqual(original, draft("ababa", 3, 1, { id: "source" }));
});

test("allows undo back to the initial value", () => {
  const original = draft("initial", 7, 2);
  const h = history();
  const edit = h.replace(original, "draft");
  assert.equal(edit.ok, true);

  const undone = h.undo(edit.draft);
  assert.equal(undone.ok, true);
  assert.deepEqual(undone.draft, original);
  assert.equal(h.undo(undone.draft).error, "NO_HISTORY");
});

test("a new edit after undo branches from the current state", () => {
  const original = draft("abcdef", 1, 3);
  const h = history();
  const first = h.replace(original, "X");
  const second = h.replace(first.draft, "Y");
  assert.equal(second.ok, true);
  const undone = h.undo(second.draft);
  assert.deepEqual(undone.draft, first.draft);

  const branch = h.replace(undone.draft, "Z");
  assert.equal(branch.ok, true);
  assert.equal(branch.draft.text, "aXZdef");
  assert.deepEqual(h.undo(branch.draft).draft, first.draft);
  assert.equal(h.undo(first.draft).ok, false);
});

test("entry exhaustion keeps the edit but marks retained history incomplete", () => {
  const h = history({ maxEntries: 1, maxRetainedText: 64 });
  const first = h.replace(draft("abcdef", 1, 2), "X");
  const second = h.replace(first.draft, "Y");

  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(second.draft.text, "aXYcdef");
  assert.equal(h.incomplete, true);
  assert.equal(h.undo(second.draft).ok, true);
  assert.equal(h.incomplete, true);
  assert.equal(h.undo(first.draft).ok, false);
});

test("retained text exhaustion is bounded and reported as incomplete", () => {
  const h = history({ maxEntries: 8, maxRetainedText: 2 });
  const first = h.replace(draft("abcd", 1, 3), "X");

  assert.equal(first.ok, true);
  assert.equal(first.draft.text, "aXd");
  assert.equal(h.incomplete, true);
  const undo = h.undo(first.draft);
  assert.equal(undo.ok, false);
  assert.equal(undo.error, "NO_HISTORY");
});
