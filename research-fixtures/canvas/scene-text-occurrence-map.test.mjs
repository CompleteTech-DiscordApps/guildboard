import test from "node:test";
import assert from "node:assert/strict";
import { previewTextOccurrenceMap } from "./scene-text-occurrence-map.mjs";

const draft = (text, selectionStart = 0, selectionEnd = selectionStart, extra = {}) => ({
  text,
  selectionStart,
  selectionEnd,
  ...extra,
});

test("returns every repeated literal match and maps selection endpoints", () => {
  const original = draft("cat cat", 4, 7, { id: "label-1" });
  const result = previewTextOccurrenceMap(original, "cat", "fox", 16);

  assert.deepEqual(result, {
    ok: true,
    draft: draft("fox fox", 4, 7, { id: "label-1" }),
    matches: [[0, 3], [4, 7]],
    selection: { start: 4, end: 7 },
  });
  assert.deepEqual(original, draft("cat cat", 4, 7, { id: "label-1" }));
});

test("matches adjacent occurrences without gaps", () => {
  const result = previewTextOccurrenceMap(draft("aaaa", 2, 4), "aa", "x", 4);

  assert.equal(result.ok, true);
  assert.deepEqual(result.matches, [[0, 2], [2, 4]]);
  assert.deepEqual(result.draft, draft("xx", 1, 2));
  assert.deepEqual(result.selection, { start: 1, end: 2 });
});

test("chooses nonoverlapping leftmost matches for overlapping possibilities", () => {
  const result = previewTextOccurrenceMap(draft("ababa", 0, 5), "aba", "X", 5);

  assert.equal(result.ok, true);
  assert.deepEqual(result.matches, [[0, 3]]);
  assert.equal(result.draft.text, "Xba");
  assert.deepEqual(result.selection, { start: 0, end: 3 });
});

test("matches punctuation literally without regular expression interpretation", () => {
  const result = previewTextOccurrenceMap(draft("A.a a.a", 0, 7), ".", "!", 7);

  assert.equal(result.ok, true);
  assert.deepEqual(result.matches, [[1, 2], [5, 6]]);
  assert.equal(result.draft.text, "A!a a!a");
});

test("matches case sensitively", () => {
  const result = previewTextOccurrenceMap(draft("A a A", 0, 5), "A", "x", 5);

  assert.equal(result.ok, true);
  assert.deepEqual(result.matches, [[0, 1], [4, 5]]);
  assert.equal(result.draft.text, "x a x");
});

test("rejects an empty query and leaves the source draft unchanged", () => {
  const original = draft("word", 1, 3, { id: "label-2" });
  const result = previewTextOccurrenceMap(original, "", "x", 10);

  assert.equal(result.ok, false);
  assert.equal(result.error, "INVALID_QUERY");
  assert.deepEqual(result.draft, original);
  assert.notEqual(result.draft, original);
  assert.deepEqual(original, draft("word", 1, 3, { id: "label-2" }));
});

test("does not search replacement text inserted during the preview", () => {
  const result = previewTextOccurrenceMap(draft("a a", 0, 3), "a", "aa", 10);

  assert.equal(result.ok, true);
  assert.deepEqual(result.matches, [[0, 1], [2, 3]]);
  assert.deepEqual(result.draft, draft("aa aa", 0, 5));
  assert.deepEqual(result.selection, { start: 0, end: 5 });
});

test("maps a reversed selection endpoint by endpoint and preserves its direction", () => {
  const result = previewTextOccurrenceMap(draft("one two one", 11, 4), "one", "1", 20);

  assert.equal(result.ok, true);
  assert.deepEqual(result.draft, draft("1 two 1", 7, 2));
  assert.deepEqual(result.selection, { start: 7, end: 2 });
});

test("uses UTF-16 ranges and maps a selection beside emoji", () => {
  const text = "😀cat😀cat";
  const result = previewTextOccurrenceMap(draft(text, 2, 5), "cat", "x", 8);

  assert.equal(text.length, 10);
  assert.equal(result.ok, true);
  assert.deepEqual(result.matches, [[2, 5], [7, 10]]);
  assert.equal(result.draft.text, "😀x😀x");
  assert.deepEqual(result.selection, { start: 2, end: 3 });
});

test("rejects the entire preview if any occurrence splits a surrogate pair", () => {
  for (const [text, query] of [
    ["😀", "\ud83d"],
    ["😀", "\ude00"],
    ["\ud83d 😀", "\ud83d"],
    ["\ude00 😀", "\ude00"],
  ]) {
    const original = draft(text, 0, text.length, { id: "label" });
    const result = previewTextOccurrenceMap(original, query, "X", 20);
    assert.deepEqual(result, {
      ok: false, draft: original, matches: [], selection: null, error: "SURROGATE_SPLIT",
    });
    assert.notEqual(result.draft, original);
    assert.deepEqual(original, draft(text, 0, text.length, { id: "label" }));
  }
});

test("accepts complete surrogate pairs and unpaired surrogates at match boundaries", () => {
  assert.equal(previewTextOccurrenceMap(draft("😀", 0, 2), "😀", "X", 2).draft.text, "X");
  assert.equal(previewTextOccurrenceMap(draft("a\ud83db", 0, 3), "\ud83d", "X", 3).draft.text, "aXb");
  assert.equal(previewTextOccurrenceMap(draft("a\ude00b", 0, 3), "\ude00", "X", 3).draft.text, "aXb");
});

test("accepts output at exactly the draft capacity", () => {
  const result = previewTextOccurrenceMap(draft("ab ab", 0, 5), "ab", "x", 3);

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "x x");
  assert.equal(result.draft.text.length, 3);
  assert.deepEqual(result.selection, { start: 0, end: 3 });
});

test("rejects the whole preview when output exceeds capacity", () => {
  const original = draft("a a", 0, 3, { id: "label-3" });
  const result = previewTextOccurrenceMap(original, "a", "long", 8);

  assert.equal(result.ok, false);
  assert.equal(result.error, "DRAFT_TOO_LONG");
  assert.deepEqual(result.draft, original);
  assert.deepEqual(original, draft("a a", 0, 3, { id: "label-3" }));
  assert.deepEqual(result.matches, []);
  assert.equal(result.selection, null);
});

test("rejects invalid draft, selection, replacement, and budget inputs", () => {
  for (const [value, query, replacement, budget] of [
    [null, "a", "x", 2],
    [draft("abc", -1, 2), "a", "x", 3],
    [draft("abc", 1.5, 2), "a", "x", 3],
    [draft("abc", 1, 2), "a", 4, 3],
    [draft("abc", 1, 2), "a", "x", -1],
    [draft("abc", 1, 2), "a", "x", 2.5],
  ]) {
    assert.doesNotThrow(() => previewTextOccurrenceMap(value, query, replacement, budget));
    assert.equal(previewTextOccurrenceMap(value, query, replacement, budget).ok, false);
  }
});
