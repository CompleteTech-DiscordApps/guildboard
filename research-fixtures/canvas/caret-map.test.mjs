import test from "node:test";
import assert from "node:assert/strict";
import { CaretMapError, caretToSegment, pointerToCaret } from "./caret-map.mjs";

const view = { zoom: 1, translateX: 0, translateY: 0, rotation: 0, originX: 0, originY: 0 };
const line = (start, end, top, runs = [], emptyX) => ({
  start, end, top, bottom: top + 10, runs,
  ...(emptyX === undefined ? {} : { emptyX }),
});
const run = (start, end, xStart, xEnd) => ({ start, end, xStart, xEnd });

test("maps grapheme runs, including emoji and combining sequences, to legal offsets", () => {
  const metrics = {
    text: "A😀e\u0301Z",
    lines: [line(0, 6, 0, [run(0, 1, 0, 10), run(1, 3, 10, 30), run(3, 5, 30, 42), run(5, 6, 42, 50)])],
  };

  assert.deepEqual(pointerToCaret(metrics, { x: 20, y: 5 }, view), { offset: 3, lineIndex: 0 });
  assert.deepEqual(pointerToCaret(metrics, { x: 36, y: 5 }, view), { offset: 5, lineIndex: 0 });
  assert.deepEqual(pointerToCaret(metrics, { x: 1, y: 5 }, view), { offset: 0, lineIndex: 0 });
});

test("midpoint ties choose the later visual grapheme boundary", () => {
  const metrics = { text: "ab", lines: [line(0, 2, 0, [run(0, 1, 0, 10), run(1, 2, 10, 30)])] };
  assert.deepEqual(pointerToCaret(metrics, { x: 5, y: 5 }, view), { offset: 1, lineIndex: 0 });
});

test("preserves both caret segments at a soft wrap", () => {
  const metrics = {
    text: "abcd",
    lines: [
      line(0, 2, 0, [run(0, 1, 0, 10), run(1, 2, 10, 20)]),
      line(2, 4, 12, [run(2, 3, 0, 10), run(3, 4, 10, 20)]),
    ],
  };
  assert.deepEqual(pointerToCaret(metrics, { x: 20, y: 5 }, view), { offset: 2, lineIndex: 0 });
  assert.deepEqual(pointerToCaret(metrics, { x: 0, y: 17 }, view), { offset: 2, lineIndex: 1 });
  assert.deepEqual(caretToSegment(metrics, { offset: 2, lineIndex: 0 }, view), {
    start: { x: 20, y: 0 }, end: { x: 20, y: 10 }, lineIndex: 0, offset: 2,
  });
  assert.deepEqual(caretToSegment(metrics, { offset: 2, lineIndex: 1 }, view), {
    start: { x: 0, y: 12 }, end: { x: 0, y: 22 }, lineIndex: 1, offset: 2,
  });
});

test("supports empty text, empty lines, and the line after a trailing newline", () => {
  const empty = { text: "", lines: [line(0, 0, 0, [], 0)] };
  assert.deepEqual(pointerToCaret(empty, { x: 80, y: 5 }, view), { offset: 0, lineIndex: 0 });
  assert.deepEqual(caretToSegment(empty, { offset: 0, lineIndex: 0 }, view).start, { x: 0, y: 0 });

  const metrics = {
    text: "a\n\n",
    lines: [
      line(0, 1, 0, [run(0, 1, 0, 8)]),
      line(2, 2, 12, [], 0),
      line(3, 3, 24, [], 0),
    ],
  };
  assert.deepEqual(pointerToCaret(metrics, { x: 4, y: 17 }, view), { offset: 2, lineIndex: 1 });
  assert.deepEqual(caretToSegment(metrics, { offset: 3, lineIndex: 2 }, view).start, { x: 0, y: 24 });
});

test("uses and validates the supplied origin for empty-line carets", () => {
  const transformed = { zoom: 2, translateX: 7, translateY: -3, rotation: Math.PI / 2, originX: 10, originY: 5 };
  const metrics = {
    text: "a\n\n",
    lines: [line(0, 1, 0, [run(0, 1, 100, 108)]), line(2, 2, 12, [], 100), line(3, 3, 24, [], 100)],
  };

  assert.deepEqual(pointerToCaret(metrics, { x: 10, y: 184 }, transformed), { offset: 2, lineIndex: 1 });
  const segment = caretToSegment(metrics, { offset: 2, lineIndex: 1 }, transformed);
  assert.ok(Math.abs(segment.start.x - 20) < 1e-12);
  assert.ok(Math.abs(segment.end.x) < 1e-12);
  assert.equal(segment.start.y, 184);
  assert.equal(segment.end.y, 184);
  assert.equal(segment.lineIndex, 1);
  assert.equal(segment.offset, 2);

  for (const emptyX of [undefined, NaN, Infinity]) {
    const invalid = { text: "", lines: [line(0, 0, 0, [], emptyX)] };
    assert.throws(() => pointerToCaret(invalid, { x: 0, y: 5 }, view), error =>
      error instanceof CaretMapError && error.code === "INCONSISTENT_LINE_METRICS");
  }
});

test("inverts and reapplies zoom, translation, and element rotation", () => {
  const metrics = { text: "xy", lines: [line(0, 2, 0, [run(0, 1, 0, 10), run(1, 2, 10, 20)])] };
  const transformed = { zoom: 2, translateX: 7, translateY: -3, rotation: Math.PI / 2, originX: 10, originY: 5 };
  const point = { x: 2 * (7 + 10), y: 2 * (-3 + 5) };
  const caret = pointerToCaret(metrics, point, transformed);
  assert.deepEqual(caret, { offset: 1, lineIndex: 0 });
  const segment = caretToSegment(metrics, caret, transformed);
  assert.deepEqual([segment.start.x, segment.end.x], [44, 24]);
  assert.ok(Math.abs(segment.start.y - 4) < 1e-12);
  assert.ok(Math.abs(segment.end.y - 4) < 1e-12);
  assert.equal(segment.lineIndex, 0);
  assert.equal(segment.offset, 1);
});

test("rejects visual reordering instead of guessing bidi caret placement", () => {
  const metrics = { text: "ab", lines: [line(0, 2, 0, [run(0, 1, 10, 20), run(1, 2, 0, 10)])] };
  assert.throws(() => pointerToCaret(metrics, { x: 10, y: 5 }, view), error =>
    error instanceof CaretMapError && error.code === "UNSUPPORTED_VISUAL_ORDER");
});

test("rejects inconsistent line offsets, vertical metrics, and missing caret boundaries", () => {
  const cases = [
    { text: "ab", lines: [line(0, 1, 0, [run(0, 1, 0, 5)])] },
    { text: "ab", lines: [line(0, 2, 0, [run(0, 1, 0, 5)]), line(1, 2, 8, [run(1, 2, 0, 5)])] },
    { text: "ab", lines: [line(0, 2, 0, [run(0, 1, 0, 5), run(1, 2, 6, 10)])] },
  ];
  for (const metrics of cases) {
    assert.throws(() => pointerToCaret(metrics, { x: 0, y: 0 }, view), CaretMapError);
  }
  const valid = { text: "ab", lines: [line(0, 2, 0, [run(0, 1, 0, 5), run(1, 2, 5, 10)])] };
  assert.throws(() => caretToSegment(valid, { offset: 1.5, lineIndex: 0 }, view), error => error.code === "INVALID_CARET");
});
