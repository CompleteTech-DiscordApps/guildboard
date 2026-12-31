import test from "node:test";
import assert from "node:assert/strict";
import { pastePlainTextIntoDraft } from "./scene-text-hard-breaks.mjs";

const draft = (text, selectionStart, selectionEnd, extra = {}) => ({
  text,
  selectionStart,
  selectionEnd,
  ...extra,
});

test("normalizes mixed CR, LF, and CRLF and maps each source boundary", () => {
  const result = pastePlainTextIntoDraft(draft("ab", 1, 1), "A\rB\nC\r\nD", 20);

  assert.equal(result.ok, true);
  assert.equal(result.normalizedReplacement, "A\nB\nC\nD");
  assert.equal(result.draft.text, "aA\nB\nC\nDb");
  assert.deepEqual(result.sourceBoundaryToDraftOffset, [1, 2, 3, 4, 5, 6, 6, 7, 8]);
  assert.equal(result.caret, 8);
});

test("replaces a selection that crosses an existing line break", () => {
  const result = pastePlainTextIntoDraft(draft("one\ntwo\nthree", 2, 7), "X\r\nY", 20);

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "onX\nY\nthree");
  assert.equal(result.draft.selectionStart, 5);
  assert.equal(result.draft.selectionEnd, 5);
});

test("keeps trailing blank lines and maps end boundaries", () => {
  const result = pastePlainTextIntoDraft(draft("z", 1, 1), "tail\r\n\n", 10);

  assert.equal(result.ok, true);
  assert.equal(result.normalizedReplacement, "tail\n\n");
  assert.equal(result.draft.text, "ztail\n\n");
  assert.deepEqual(result.sourceBoundaryToDraftOffset, [1, 2, 3, 4, 5, 5, 6, 7]);
  assert.equal(result.sourceBoundaryToDraftOffset.at(-1), result.caret);
});

test("marks CRLF's interior source boundary with left affinity", () => {
  const result = pastePlainTextIntoDraft(draft("", 0, 0), "\r\n", 1);

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "\n");
  assert.deepEqual(result.sourceBoundaryToDraftOffset, [0, 0, 1]);
});

test("maps source boundaries around a surrogate pair and marks its interior unsafe", () => {
  const result = pastePlainTextIntoDraft(draft("q", 1, 1), "A😀B", 6);

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "qA😀B");
  assert.deepEqual(result.sourceBoundaryToDraftOffset, [1, 2, null, 4, 5]);
});

test("preserves a valid surrogate selection boundary in the existing draft", () => {
  const result = pastePlainTextIntoDraft(draft("A😀B", 3, 3), "!", 5);

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "A😀!B");
  assert.equal(result.caret, 4);
});

test("inherits replaceTextRange rejection when a draft boundary splits a surrogate", () => {
  const original = Object.freeze(draft("A😀B", 2, 3));
  const result = pastePlainTextIntoDraft(original, "x", 10);

  assert.equal(result.ok, false);
  assert.equal(result.error, "SURROGATE_SPLIT");
  assert.deepEqual(result.draft, original);
  assert.notEqual(result.draft, original);
  assert.equal(original.text, "A😀B");
});

test("accepts an exact UTF-16 length budget", () => {
  const result = pastePlainTextIntoDraft(draft("ab", 1, 1), "😀", 4);

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "a😀b");
  assert.equal(result.draft.text.length, 4);
  assert.equal(result.caret, 3);
});

test("rejects an exceeded length budget with an unchanged detached preview", () => {
  const original = Object.freeze(draft("abcd", 1, 3, { tag: "source" }));
  const result = pastePlainTextIntoDraft(original, "long\r\ntext", 8);

  assert.equal(result.ok, false);
  assert.equal(result.error, "DRAFT_TOO_LONG");
  assert.deepEqual(result.draft, original);
  assert.notEqual(result.draft, original);
  assert.equal(original.text, "abcd");
  assert.equal(original.selectionStart, 1);
  assert.equal(original.selectionEnd, 3);
});

test("does not mutate frozen source draft or return an aliased boundary preview", () => {
  const original = Object.freeze(draft("xy", 1, 1, { tag: "source" }));
  const result = pastePlainTextIntoDraft(original, "a\r\nb", 10);

  assert.equal(result.ok, true);
  assert.deepEqual(original, draft("xy", 1, 1, { tag: "source" }));
  assert.notEqual(result.draft, original);
  assert.deepEqual(result.draft, draft("xa\nby", 4, 4, { tag: "source" }));
  assert.notEqual(result.sourceBoundaryToDraftOffset, original.sourceBoundaryToDraftOffset);
  result.sourceBoundaryToDraftOffset[0] = 999;
  assert.equal(result.caret, 4);
});

test("returns a detached preview for invalid source input", () => {
  const original = Object.freeze(draft("safe", 1, 2));
  const result = pastePlainTextIntoDraft(original, null, 10);

  assert.equal(result.ok, false);
  assert.equal(result.error, "INVALID_SOURCE");
  assert.deepEqual(result.draft, original);
  assert.notEqual(result.draft, original);
  assert.equal(original.text, "safe");
});

test("bounds malformed source, draft, and budget without throwing", () => {
  for (const [value, source, budget] of [
    [draft("abc", 0, 1), 4, 4],
    [null, "x", 2],
    [draft("abc", -1, 1), "x", 4],
    [draft("abc", 0, 1), "x", -1],
  ]) {
    assert.doesNotThrow(() => pastePlainTextIntoDraft(value, source, budget));
    assert.equal(pastePlainTextIntoDraft(value, source, budget).ok, false);
  }
});
