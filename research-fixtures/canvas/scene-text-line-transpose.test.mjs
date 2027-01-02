import test from "node:test";
import assert from "node:assert/strict";
import { transposeSelectedTextLines } from "./scene-text-line-transpose.mjs";

const draft = (text, selectionStart, selectionEnd, extra = {}) => ({
  text,
  selectionStart,
  selectionEnd,
  ...extra,
});

const move = (text, start, end, direction, options = {}) =>
  transposeSelectedTextLines(draft(text, start, end), { direction, ...options });

test("moves a selected hard line down and back up while retaining mixed separators", () => {
  const source = draft("top\r\none\n two\r\nlast", 5, 9, { id: "text-1" });
  const down = transposeSelectedTextLines(source, { direction: "down" });

  assert.equal(down.ok, true);
  assert.equal(down.draft.text, "top\r\n two\none\r\nlast");
  assert.deepEqual([down.draft.selectionStart, down.draft.selectionEnd], [10, 15]);
  assert.deepEqual(source, draft("top\r\none\n two\r\nlast", 5, 9, { id: "text-1" }));

  const up = transposeSelectedTextLines(down.draft, { direction: "up" });
  assert.equal(up.draft.text, source.text);
  assert.deepEqual([up.draft.selectionStart, up.draft.selectionEnd], [5, 9]);
});

test("preserves a reversed selection and maps an endpoint at the next line start", () => {
  const result = move("first\r\nchosen\nnext", 14, 7, "up");

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "chosen\r\nfirst\nnext");
  assert.deepEqual([result.draft.selectionStart, result.draft.selectionEnd], [8, 0]);
});

test("moves a selected line across a blank line and keeps its separator", () => {
  const down = move("a\n\nb", 3, 4, "up");
  assert.equal(down.draft.text, "a\nb\n");
  assert.deepEqual([down.draft.selectionStart, down.draft.selectionEnd], [2, 3]);

  const restored = transposeSelectedTextLines(down.draft, { direction: "down" });
  assert.equal(restored.draft.text, "a\n\nb");
  assert.deepEqual([restored.draft.selectionStart, restored.draft.selectionEnd], [3, 4]);
});

test("refuses a move that would combine separate CR and LF hard breaks", () => {
  const original = draft("a\rb\n\nc", 4, 4);
  const result = transposeSelectedTextLines(original, { direction: "up" });

  assert.equal(result.ok, false);
  assert.equal(result.error, "SEPARATOR_COLLISION");
  assert.deepEqual(result.draft, original);
  assert.equal(result.draft.text.split(/\r\n|\r|\n/).length, 4);
});

test("refuses to move a selected trailing blank line to EOF", () => {
  for (const [start, end] of [[0, 3], [3, 0]]) {
    const original = draft("a\n\nb", start, end);
    const result = transposeSelectedTextLines(original, { direction: "down" });

    assert.equal(result.ok, false);
    assert.equal(result.error, "SELECTION_UNREPRESENTABLE");
    assert.deepEqual(result.draft, original);
  }
});

test("refuses to collapse a selected line break at EOF", () => {
  for (const separator of ["\n", "\r", "\r\n"]) {
    const text = `abc${separator}x`;
    for (const [start, end] of [[3, 3 + separator.length], [3 + separator.length, 3]]) {
      const original = draft(text, start, end);
      const result = transposeSelectedTextLines(original, { direction: "down" });
      assert.equal(result.ok, false);
      assert.equal(result.error, "SELECTION_UNREPRESENTABLE");
      assert.deepEqual(result.draft, original);
    }
  }
});

test("handles a final newline and preserves the selected logical line", () => {
  const result = move("first\nsecond\n", 6, 13, "up");

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "second\nfirst\n");
  assert.deepEqual([result.draft.selectionStart, result.draft.selectionEnd], [0, 7]);
});

test("keeps emoji intact and preserves endpoint offsets within moved lines", () => {
  const result = move("head\nA😀B\ntail", 6, 9, "down");

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "head\ntail\nA😀B");
  assert.deepEqual([result.draft.selectionStart, result.draft.selectionEnd], [11, 14]);
});

test("refuses moving beyond either draft boundary without changing the draft", () => {
  for (const [text, start, end, direction] of [
    ["one\ntwo", 0, 3, "up"],
    ["one\ntwo", 4, 7, "down"],
  ]) {
    const original = Object.freeze(draft(text, start, end, { tag: "source" }));
    const result = transposeSelectedTextLines(original, { direction });
    assert.equal(result.ok, false);
    assert.equal(result.error, "LINE_BOUNDARY");
    assert.deepEqual(result.draft, original);
    assert.notEqual(result.draft, original);
  }
});

test("rejects malformed, out-of-range, CRLF-splitting, and surrogate-splitting offsets", () => {
  for (const candidate of [
    draft("abc\ndef", -1, 2),
    draft("abc\ndef", 1.5, 4),
    draft("abc\ndef", 1, 8),
    draft("a\r\nb", 2, 4),
    draft("A😀\nB", 2, 5),
    { text: "a\nb", selectionEnd: 2 },
  ]) {
    const result = transposeSelectedTextLines(candidate, { direction: "down" });
    assert.equal(result.ok, false);
    assert.equal(result.error, "INVALID_RANGE");
  }
});

test("bounds line-table work before allocating it", () => {
  const original = Object.freeze(draft("a\nb\nc\nd", 0, 1, { marker: true }));
  const result = transposeSelectedTextLines(original, { direction: "down", maxLines: 3 });

  assert.equal(result.ok, false);
  assert.equal(result.error, "LINE_LIMIT");
  assert.deepEqual(result.draft, original);
  assert.notEqual(result.draft, original);
  assert.equal(transposeSelectedTextLines(original, { direction: "down", maxLines: 0 }).error, "INVALID_LINE_LIMIT");
});

test("validates direction and handles an empty draft", () => {
  assert.equal(transposeSelectedTextLines(draft("", 0, 0), { direction: "up" }).error, "LINE_BOUNDARY");
  assert.equal(transposeSelectedTextLines(draft("a\nb", 0, 1), { direction: "sideways" }).error, "INVALID_DIRECTION");
});
