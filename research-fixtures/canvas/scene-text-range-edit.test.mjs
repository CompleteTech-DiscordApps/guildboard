import test from "node:test";
import assert from "node:assert/strict";
import { replaceTextRange } from "./scene-text-range-edit.mjs";

const draft = (text, selectionStart, selectionEnd, extra = {}) => ({
  text,
  selectionStart,
  selectionEnd,
  ...extra,
});

test("replaces a forward selected range and collapses the caret", () => {
  const original = draft("hello world", 6, 11, { id: "label-1" });
  const result = replaceTextRange(original, "there", 32);

  assert.deepEqual(result, {
    ok: true,
    draft: draft("hello there", 11, 11, { id: "label-1" }),
    caret: 11,
  });
  assert.deepEqual(original, draft("hello world", 6, 11, { id: "label-1" }));
});

test("replaces a reversed selection using its ordered bounds", () => {
  const result = replaceTextRange(draft("abcdef", 5, 2), "X", 10);

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "abXf");
  assert.equal(result.caret, 3);
  assert.equal(result.draft.selectionStart, 3);
  assert.equal(result.draft.selectionEnd, 3);
});

test("preserves multiline replacement text", () => {
  const result = replaceTextRange(draft("abef", 2, 2), "c\nd", 8);

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "abc\ndef");
  assert.equal(result.caret, 5);
});

test("deletes a selected range with an empty replacement", () => {
  const result = replaceTextRange(draft("abcdef", 1, 4), "", 6);

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "aef");
  assert.equal(result.caret, 1);
});

test("inserts beside an emoji using UTF-16 selection offsets", () => {
  const text = "A😀B";
  const result = replaceTextRange(draft(text, 3, 3), "!", 5);

  assert.equal(text.length, 4);
  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "A😀!B");
  assert.equal(result.caret, 4);
});

test("allows offsets between a base character and a combining mark", () => {
  const result = replaceTextRange(draft("e\u0301x", 1, 1), "-", 4);

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "e-\u0301x");
  assert.equal(result.caret, 2);
});

test("accepts an exactly full draft budget", () => {
  const result = replaceTextRange(draft("ab", 1, 1), "cd", 4);

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "acdb");
  assert.equal(result.draft.text.length, 4);
  assert.equal(result.caret, 3);
});

test("accepts empty draft and empty replacement at the zero budget", () => {
  const result = replaceTextRange(draft("", 0, 0), "", 0);

  assert.equal(result.ok, true);
  assert.deepEqual(result.draft, draft("", 0, 0));
  assert.equal(result.caret, 0);
});

test("rejects an invalid start and preserves text and selection", () => {
  const original = draft("abc", -1, 2, { id: "label-2" });
  const result = replaceTextRange(original, "x", 10);

  assert.equal(result.ok, false);
  assert.equal(result.error, "INVALID_RANGE");
  assert.deepEqual(result.draft, original);
  assert.notEqual(result.draft, original);
  assert.deepEqual(original, draft("abc", -1, 2, { id: "label-2" }));
});

test("rejects an invalid end independently", () => {
  const original = draft("abc", 1, 4);
  const result = replaceTextRange(original, "x", 10);

  assert.equal(result.ok, false);
  assert.equal(result.error, "INVALID_RANGE");
  assert.deepEqual(result.draft, original);
});

test("rejects a boundary that splits a surrogate pair", () => {
  const original = draft("A😀B", 2, 3);
  const result = replaceTextRange(original, "x", 10);

  assert.equal(result.ok, false);
  assert.equal(result.error, "SURROGATE_SPLIT");
  assert.deepEqual(result.draft, original);
  assert.deepEqual(original, draft("A😀B", 2, 3));
});

test("rejects a surrogate split at the range end", () => {
  const original = draft("A😀B", 1, 2);
  const result = replaceTextRange(original, "x", 10);

  assert.equal(result.ok, false);
  assert.equal(result.error, "SURROGATE_SPLIT");
  assert.deepEqual(result.draft, original);
  assert.deepEqual(original, draft("A😀B", 1, 2));
});

test("rejects an over-budget edit without changing text or selection", () => {
  const original = draft("abcd", 1, 3);
  const result = replaceTextRange(original, "long", 5);

  assert.equal(result.ok, false);
  assert.equal(result.error, "DRAFT_TOO_LONG");
  assert.deepEqual(result.draft, original);
  assert.deepEqual(original, draft("abcd", 1, 3));
});

test("rejects malformed drafts, replacements, and budgets without throwing", () => {
  for (const [value, replacement, budget] of [
    [null, "x", 2],
    [draft("abc", 1.5, 2), "x", 3],
    [draft("abc", 1, 2), 4, 3],
    [draft("abc", 1, 2), "x", -1],
    [draft("abc", 1, 2), "x", 2.5],
  ]) {
    assert.doesNotThrow(() => replaceTextRange(value, replacement, budget));
    assert.equal(replaceTextRange(value, replacement, budget).ok, false);
  }
});
