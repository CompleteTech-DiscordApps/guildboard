import assert from "node:assert/strict";
import test from "node:test";
import { measureTextSelectionBoxes } from "./scene-text-selection-boxes.mjs";

function layout(text, selectionStart, selectionEnd, lines, extra = {}) {
  return { text, selectionStart, selectionEnd, lines, ...extra };
}

function line(start, end, top, bottom, runs = []) {
  return { start, end, top, bottom, runs };
}

function run(start, end, edges, overrides = {}) {
  return { start, end, edges, ...overrides };
}

test("returns a selected box for a reversed UTF-16 selection", () => {
  const result = measureTextSelectionBoxes(layout("abcd", 3, 1, [
    line(0, 4, 10, 20, [run(0, 4, [0, 5, 10, 15, 20])]),
  ]));
  assert.deepEqual(result, {
    ok: true,
    boxes: [{ line: 0, left: 5, right: 15, top: 10, bottom: 20 }],
    breaks: [],
    caret: null,
  });
});

test("keeps wrapped text on separate visual lines and marks selected breaks", () => {
  const result = measureTextSelectionBoxes(layout("abc\ndef", 1, 6, [
    line(0, 3, 0, 10, [run(0, 3, [0, 4, 8, 12])]),
    line(4, 7, 12, 22, [run(4, 7, [0, 6, 12, 18])]),
  ]));
  assert.deepEqual(result.boxes, [
    { line: 0, left: 4, right: 12, top: 0, bottom: 10 },
    { line: 1, left: 0, right: 12, top: 12, bottom: 22 },
  ]);
  assert.deepEqual(result.breaks, [{ offset: 3, fromLine: 0, toLine: 1 }]);
});

test("keeps mixed visual directions as disjoint boxes on one line", () => {
  const result = measureTextSelectionBoxes(layout("abcd", 0, 4, [
    line(0, 4, 2, 12, [
      run(0, 2, [0, 5, 10]),
      run(2, 4, [30, 20, 10]),
    ]),
  ]));
  assert.deepEqual(result.boxes, [
    { line: 0, left: 0, right: 10, top: 2, bottom: 12 },
    { line: 0, left: 10, right: 30, top: 2, bottom: 12 },
  ]);
});

test("returns an explicit caret on an empty line", () => {
  const result = measureTextSelectionBoxes(layout("a\n\nb", 2, 2, [
    line(0, 1, 0, 8, [run(0, 1, [0, 5])]),
    line(2, 2, 10, 18),
    line(3, 4, 20, 28, [run(3, 4, [0, 7])]),
  ]));
  assert.deepEqual(result, {
    ok: true,
    boxes: [],
    breaks: [],
    caret: { line: 1, x: 0, top: 10, bottom: 18 },
  });
});

test("supports adjacent runs, repeated visual edges, and a range ending at a line boundary", () => {
  const result = measureTextSelectionBoxes(layout("a\nb", 0, 2, [
    line(0, 1, 0, 8, [run(0, 1, [3, 3])]),
    line(2, 3, 10, 18, [run(2, 3, [9, 16])]),
  ]));
  assert.deepEqual(result.boxes, []);
  assert.deepEqual(result.breaks, [{ offset: 1, fromLine: 0, toLine: 1 }]);
});

test("keeps measurements from adjacent runs as separate visual boxes", () => {
  const result = measureTextSelectionBoxes(layout("abcd", 1, 3, [
    line(0, 4, 4, 14, [run(0, 2, [0, 6, 12]), run(2, 4, [20, 26, 32])]),
  ]));
  assert.deepEqual(result.boxes, [
    { line: 0, left: 6, right: 12, top: 4, bottom: 14 },
    { line: 0, left: 20, right: 26, top: 4, bottom: 14 },
  ]);
});

test("rejects split surrogate boundaries, malformed coverage, metrics, and excessive input atomically", () => {
  const base = layout("A😀B", 1, 3, [line(0, 4, 0, 10, [run(0, 4, [0, 2, 4, 6, 8])])]);
  assert.equal(measureTextSelectionBoxes({ ...base, selectionStart: 2 }).error, "SURROGATE_SPLIT");
  assert.equal(measureTextSelectionBoxes({ ...base, selectionEnd: 2 }).error, "SURROGATE_SPLIT");
  assert.equal(measureTextSelectionBoxes({ ...base, lines: [line(0, 4, 0, 10, [run(0, 2, [0, 2, 4]), run(3, 4, [6, 8])])] }).error,
    "AMBIGUOUS_COVERAGE");
  assert.equal(measureTextSelectionBoxes({ ...base, lines: [line(0, 4, 0, 10, [run(0, 4, [0, 2, NaN, 6, 8])])] }).error,
    "INVALID_METRICS");
  assert.equal(measureTextSelectionBoxes({ ...base, lines: [line(0, 4, 10, 0, [run(0, 4, [0, 2, 4, 6, 8])])] }).error,
    "INVALID_METRICS");
  assert.equal(measureTextSelectionBoxes({ ...base, text: "x".repeat(100_001) }).error, "INPUT_TOO_LARGE");
});

test("rejects overlapping runs rather than guessing which measurement owns an offset", () => {
  const result = measureTextSelectionBoxes(layout("abc", 0, 3, [
    line(0, 3, 0, 10, [run(0, 2, [0, 5, 10]), run(1, 3, [5, 10, 15])]),
  ]));
  assert.deepEqual(result, { ok: false, boxes: [], breaks: [], caret: null, error: "AMBIGUOUS_COVERAGE" });
});
