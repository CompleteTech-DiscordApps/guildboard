import test from "node:test";
import assert from "node:assert/strict";
import { deleteDraftContent } from "./draft-deletion.mjs";

const draft = (text, selectionStart, selectionEnd = selectionStart, extra = {}) => ({
  text,
  selectionStart,
  selectionEnd,
  ...extra,
});

const cases = [
  ["combining mark", "Ae\u0301B", 3, "AB", 1],
  ["family emoji", "A👨‍👩‍👧‍👦B", 12, "AB", 1],
  ["flag", "A🇺🇳B", 5, "AB", 1],
  ["CRLF", "A\r\nB", 3, "AB", 1],
  ["mixed scripts", "Aह😀B", 2, "A😀B", 1],
];

test("backspace removes one adjacent grapheme cluster", () => {
  for (const [label, text, caret, expectedText, expectedCaret] of cases) {
    const result = deleteDraftContent(draft(text, caret), "backward", text.length);
    assert.equal(result.ok, true, label);
    assert.equal(result.draft.text, expectedText, label);
    assert.equal(result.caret, expectedCaret, label);
    assert.equal(result.draft.selectionStart, expectedCaret, label);
    assert.equal(result.draft.selectionEnd, expectedCaret, label);
  }
});

test("forward delete removes one adjacent grapheme cluster", () => {
  for (const [label, text, , expectedText] of cases) {
    const result = deleteDraftContent(draft(text, 1), "forward", text.length);
    assert.equal(result.ok, true, label);
    assert.equal(result.draft.text, expectedText, label);
    assert.equal(result.caret, 1, label);
  }
});

test("deletes reversed selections using ordered grapheme boundaries", () => {
  const result = deleteDraftContent(draft("A👨‍👩‍👧‍👦B", 12, 1), "backward", 20);

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "AB");
  assert.equal(result.caret, 1);
});

test("empty drafts and both text edges are no-op deletions", () => {
  for (const [text, caret, direction] of [
    ["", 0, "backward"],
    ["", 0, "forward"],
    ["abc", 0, "backward"],
    ["abc", 3, "forward"],
  ]) {
    const result = deleteDraftContent(draft(text, caret), direction, text.length);
    assert.equal(result.ok, true);
    assert.equal(result.draft.text, text);
    assert.equal(result.caret, caret);
  }
});

test("repeated deletions advance by grapheme and keep returned UTF-16 carets", () => {
  let current = draft("A👨‍👩‍👧‍👦🇺🇳e\u0301B", 19);
  const carets = [];
  for (let i = 0; i < 3; i += 1) {
    const result = deleteDraftContent(current, "backward", 32);
    assert.equal(result.ok, true);
    current = result.draft;
    carets.push(result.caret);
  }

  assert.equal(current.text, "A👨‍👩‍👧‍👦");
  assert.deepEqual(carets, [18, 16, 12]);
});

test("refuses collapsed or selected ranges inside a grapheme cluster", () => {
  for (const [text, start, end] of [
    ["e\u0301x", 1, 1],
    ["A👨‍👩‍👧‍👦B", 2, 2],
    ["e\u0301x", 1, 2],
  ]) {
    const original = Object.freeze(draft(text, start, end, { id: "frozen" }));
    const result = deleteDraftContent(original, "backward", 32);

    assert.equal(result.ok, false);
    assert.equal(result.error, "AMBIGUOUS_GRAPHEME_RANGE");
    assert.deepEqual(result.draft, original);
    assert.notEqual(result.draft, original);
    assert.deepEqual(original, draft(text, start, end, { id: "frozen" }));
  }
});

test("preserves a valid reversed range and draft metadata on success", () => {
  const original = Object.freeze(draft("abcd", 3, 1, { id: "note-1" }));
  const result = deleteDraftContent(original, "forward", 8);

  assert.equal(result.ok, true);
  assert.deepEqual(result.draft, draft("ad", 1, 1, { id: "note-1" }));
  assert.equal(result.caret, 1);
  assert.deepEqual(original, draft("abcd", 3, 1, { id: "note-1" }));
});

test("budget failures leave frozen inputs and their selection unchanged", () => {
  const original = Object.freeze(draft("abc", 3, 3, { kind: "sticky-note" }));
  const result = deleteDraftContent(original, "backward", 1);

  assert.equal(result.ok, false);
  assert.equal(result.error, "DRAFT_TOO_LONG");
  assert.deepEqual(result.draft, original);
  assert.notEqual(result.draft, original);
  assert.deepEqual(original, draft("abc", 3, 3, { kind: "sticky-note" }));
});

test("invalid direction and range fail without changing frozen input", () => {
  const original = Object.freeze(draft("abc", 1, 1));
  const direction = deleteDraftContent(original, "sideways", 8);
  const range = deleteDraftContent(draft("abc", -1), "backward", 8);

  assert.equal(direction.error, "INVALID_DIRECTION");
  assert.deepEqual(direction.draft, original);
  assert.equal(range.error, "INVALID_RANGE");
  assert.deepEqual(range.draft, draft("abc", -1));
  assert.deepEqual(original, draft("abc", 1));
});
