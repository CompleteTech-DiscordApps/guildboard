import test from "node:test";
import assert from "node:assert/strict";
import { previewTextDragRange } from "./scene-text-drag-range.mjs";
import { replaceTextRange } from "./scene-text-range-edit.mjs";

const draft = (text, selectionStart, selectionEnd) => ({
  text,
  selectionStart,
  selectionEnd,
  id: "label-1",
});

function expectPreview(source, destination, mode, budget, expected) {
  const result = previewTextDragRange(Object.freeze(source), destination, mode, budget);
  assert.deepEqual(result, { ok: true, draft: expected, caret: expected.selectionEnd });
  assert.notEqual(result.draft, source);
  return result.draft;
}

function expectRefusal(source, destination, mode, budget, error) {
  const before = structuredClone(source);
  const result = previewTextDragRange(Object.freeze(source), destination, mode, budget);
  assert.deepEqual(result, { ok: false, draft: before, caret: null, error });
  assert.deepEqual(source, before);
  if (source !== null) assert.notEqual(result.draft, source);
}

test("moves right using the original drop offset and left without shifting it", () => {
  expectPreview(draft("AcatBCD", 1, 4), 6, "move", 7, draft("ABCcatD", 3, 6));
  expectPreview(draft("ABCcatD", 6, 3), 1, "move", 7, draft("AcatBCD", 4, 1));
});

test("selects the moved occurrence even when identical words leave text unchanged", () => {
  const moved = expectPreview(draft("go go go ", 3, 6), 9, "move", 9, draft("go go go ", 6, 9));
  assert.equal(replaceTextRange(moved, "stop", 10).draft.text, "go go stop");
});

test("a move onto either edge or inside the selection keeps the original direction", () => {
  const source = draft("abcde", 4, 1);
  for (const at of [1, 2, 3, 4]) {
    expectPreview(source, at, "move", 5, source);
  }
});

test("copies at the original offset, including inside the source, and selects the copy", () => {
  const source = draft("abcd", 3, 1);
  expectPreview(source, 0, "copy", 6, draft("bcabcd", 2, 0));
  expectPreview(source, 2, "copy", 6, draft("abbccd", 4, 2));
  expectPreview(source, 4, "copy", 6, draft("abcdbc", 6, 4));
});

test("moves an entire emoji sequence and CRLF without normalizing line breaks", () => {
  const chunk = "👩🏽‍💻\r\n";
  const text = "x" + chunk + "y";
  const source = draft(text, 1 + chunk.length, 1);
  expectPreview(source, 0, "move", text.length, draft(chunk + "xy", chunk.length, 0));
  expectPreview(source, text.length, "move", text.length, draft("xy" + chunk, text.length, 2));
});

test("counts UTF-16 units for the final budget and refuses an oversized copy atomically", () => {
  const source = draft("A😀B", 1, 3);
  expectPreview(source, 4, "copy", 6, draft("A😀B😀", 4, 6));
  expectRefusal(source, 4, "copy", 5, "DRAFT_TOO_LONG");
  expectRefusal(source, 0, "move", 3, "DRAFT_TOO_LONG");
});

test("rejects malformed UTF-16 anywhere in the draft and split pairs at every endpoint", () => {
  for (const text of ["a\ud800b", "a\udc00b"]) {
    expectRefusal(draft(text, 0, 1), 3, "copy", 8, "INVALID_UTF16");
  }
  expectRefusal(draft("A😀B", 2, 3), 0, "move", 8, "SURROGATE_SPLIT");
  expectRefusal(draft("A😀B", 1, 2), 4, "copy", 8, "SURROGATE_SPLIT");
  expectRefusal(draft("A😀B", 0, 1), 2, "move", 8, "SURROGATE_SPLIT");
});

test("checks source and destination graphemes before even an in-range no-op", () => {
  for (const [cluster, split] of [
    ["e\u0301", 1],
    ["👩🏽‍💻", 2],
    ["👩🏽‍💻", 5],
    ["🇨🇦", 2],
    ["\r\n", 1],
  ]) {
    const text = cluster + "!";
    const end = cluster.length;
    expectRefusal(draft(text, split, end), text.length, "move", 32, "GRAPHEME_SPLIT");
    expectRefusal(draft(text, 0, split), text.length, "copy", 32, "GRAPHEME_SPLIT");
    expectRefusal(draft(text, end, text.length), split, "copy", 32, "GRAPHEME_SPLIT");
    expectRefusal(draft(text, end, 0), split, "move", 32, "GRAPHEME_SPLIT");
  }
});

test("refuses a translated drop inside a flag formed by removing the source", () => {
  // Removing x pairs the regional indicators as AB and CD. Offset 7 maps to 6, inside CD.
  expectRefusal(draft("🇦x🇧🇨🇩", 2, 3), 7, "move", 9, "GRAPHEME_SPLIT");
});

test("returns the original draft if a new cluster spans a selection boundary", () => {
  expectRefusal(draft("\rA\n", 0, 1), 2, "move", 3, "GRAPHEME_SPLIT");
  expectRefusal(draft("\rA\n", 2, 3), 1, "copy", 4, "GRAPHEME_SPLIT");
  expectRefusal(draft("\u0301ab", 0, 1), 3, "move", 3, "GRAPHEME_SPLIT");
});

test("refuses invalid or empty source ranges, invalid drops, modes and budgets", () => {
  expectRefusal(null, 0, "move", 8, "INVALID_DRAFT");
  expectRefusal(draft(123, 0, 1), 2, "copy", 8, "INVALID_DRAFT");
  for (const [start, end] of [
    [-1, 2],
    [1, 4],
    [2, 2],
    [0.5, 2],
    [0, undefined],
  ]) {
    expectRefusal(draft("abc", start, end), 3, "move", 8, "INVALID_RANGE");
  }
  const source = draft("abc", 0, 2);
  for (const at of [-1, 4, 0.5, "1", NaN, Infinity, null, undefined]) {
    expectRefusal(source, at, "move", 8, "INVALID_DESTINATION");
  }
  expectRefusal(source, 3, "cut", 8, "INVALID_MODE");
  for (const budget of [-1, 1.5, "8", NaN, Infinity, undefined]) {
    expectRefusal(source, 3, "copy", budget, "INVALID_BUDGET");
  }
});
