import test from "node:test";
import assert from "node:assert/strict";
import { previewTextDraftRebase } from "./text-draft-rebase.mjs";

const preview = (baseline, selectionStart, selectionEnd, remoteStart, remoteEnd, remoteText, localText, maxDraftLength = 128) =>
  previewTextDraftRebase({
    baseline,
    selectionStart,
    selectionEnd,
    remote: { baseText: baseline, start: remoteStart, end: remoteEnd, replacement: remoteText },
    localReplacement: localText,
    maxDraftLength,
  });

test("translates a local selection after an earlier remote edit", () => {
  const result = preview("one two three", 8, 13, 0, 3, "ONE", "THREE");
  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "ONE two THREE");
  assert.deepEqual([result.draft.selectionStart, result.draft.selectionEnd], [13, 13]);
});

test("keeps a local selection before a later remote edit", () => {
  const result = preview("one two three", 0, 3, 8, 13, "THREE", "ONE");
  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "ONE two THREE");
});

test("translates reversed selections without changing their direction", () => {
  const result = preview("abc def", 7, 4, 0, 3, "long", "XYZ");
  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "long XYZ");
  assert.deepEqual([result.remoteDraft.selectionStart, result.remoteDraft.selectionEnd], [8, 5]);
});

test("treats touching edit ranges as disjoint", () => {
  const before = preview("abcdef", 2, 4, 0, 2, "XY", "Z");
  const after = preview("abcdef", 0, 2, 2, 4, "XY", "Z");
  assert.equal(before.draft.text, "XYZef");
  assert.equal(after.draft.text, "ZXYef");
});

test("translates an empty local range after an earlier remote insertion", () => {
  const result = preview("abcd", 3, 3, 1, 1, "!", "?", 8);
  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "a!bc?d");
});

test("keeps an empty local range before a later remote insertion", () => {
  const result = preview("abcd", 1, 1, 3, 3, "!", "?", 8);
  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "a?bc!d");
});

test("leaves an insertion at the local selection end after the local replacement", () => {
  const result = preview("abcd", 1, 3, 3, 3, "!", "X", 8);
  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "aX!d");
});

test("reviews overlapping ranges and keeps the original draft intact", () => {
  const input = { baseline: "abcdef", selectionStart: 1, selectionEnd: 4,
    remote: { baseText: "abcdef", start: 3, end: 5, replacement: "Q" },
    localReplacement: "X", maxDraftLength: 16 };
  const original = structuredClone(input);
  const result = previewTextDraftRebase(input);
  assert.equal(result.ok, false);
  assert.equal(result.status, "needs-review");
  assert.equal(result.error, "OVERLAPPING_RANGES");
  assert.deepEqual(result.draft, { text: "abcdef", selectionStart: 1, selectionEnd: 4 });
  assert.deepEqual(input, original);
});

test("reviews ambiguous simultaneous insertions at one caret", () => {
  const result = preview("abcd", 2, 2, 2, 2, "R", "L");
  assert.equal(result.error, "AMBIGUOUS_SIMULTANEOUS_INSERTIONS");
  assert.equal(result.draft.text, "abcd");
});

test("uses UTF-16 offsets and preserves astral characters", () => {
  const result = preview("A😀BC", 4, 5, 0, 1, "AB", "C");
  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "AB😀BC");
});

test("refuses boundaries that split an astral character", () => {
  const result = preview("A😀B", 2, 3, 0, 0, "!", "X");
  assert.equal(result.error, "SURROGATE_SPLIT");
  assert.equal(result.draft.text, "A😀B");
});

test("refuses stale baseline data without changing the original draft", () => {
  const result = previewTextDraftRebase({
    baseline: "new text", selectionStart: 4, selectionEnd: 8,
    remote: { baseText: "old text", start: 0, end: 3, replacement: "OLD" },
    localReplacement: "draft", maxDraftLength: 32,
  });
  assert.equal(result.error, "STALE_BASELINE");
  assert.deepEqual(result.draft, { text: "new text", selectionStart: 4, selectionEnd: 8 });
});

test("applies the final length bound through replaceTextRange", () => {
  const result = preview("abcd", 1, 3, 0, 0, "!", "long", 6);
  assert.equal(result.error, "DRAFT_TOO_LONG");
  assert.deepEqual(result.draft, { text: "abcd", selectionStart: 1, selectionEnd: 3 });
});

test("reviews non-number selection offsets and preserves the original draft", () => {
  for (const [selectionStart, selectionEnd] of [[1n, 2], [1, Symbol("end")], ["1", 2]]) {
    const result = previewTextDraftRebase({
      baseline: "abc", selectionStart, selectionEnd,
      remote: { baseText: "abc", start: 0, end: 0, replacement: "!" },
      localReplacement: "X", maxDraftLength: 8,
    });
    assert.equal(result.ok, false);
    assert.equal(result.status, "needs-review");
    assert.equal(result.error, "INVALID_RANGE");
    assert.deepEqual(result.draft, { text: "abc", selectionStart, selectionEnd });
  }
});

test("reviews a missing or null request without throwing", () => {
  for (const request of [undefined, null]) {
    const result = previewTextDraftRebase(request);
    assert.equal(result.ok, false);
    assert.equal(result.status, "needs-review");
    assert.equal(result.error, "INVALID_DRAFT");
    assert.equal(result.draft, undefined);
  }
});
