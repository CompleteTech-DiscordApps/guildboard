import test from "node:test";
import assert from "node:assert/strict";
import { moveTextVertically } from "./scene-text-vertical-motion.mjs";
import { replaceTextRange } from "./scene-text-range-edit.mjs";

const draft = (text, selectionStart, selectionEnd = selectionStart) =>
  Object.freeze({ text, selectionStart, selectionEnd, kind: "sticky" });
const stop = (offset, x, affinity = "none") => Object.freeze({ offset, x, affinity });

function move(original, lines, options, expected, desiredX, affinity = "none") {
  const result = moveTextVertically(original, lines, options);
  assert.deepEqual(result, {
    ok: true,
    draft: expected,
    caret: expected.selectionEnd,
    desiredX,
    affinity,
  });
  assert.notEqual(result.draft, original);
  return result;
}

function refuse(original, lines, options, error) {
  const result = moveTextVertically(original, lines, options);
  assert.deepEqual(result, { ok: false, draft: original, caret: null, error });
  if (original && typeof original === "object") assert.notEqual(result.draft, original);
}

test("carries the measured x past a narrow line and an empty line in both directions", () => {
  const text = "Wi!\ni\n\nWWW";
  const lines = Object.freeze([
    Object.freeze([stop(0, 0), stop(1, 12), stop(2, 13.5), stop(3, 16)]),
    Object.freeze([stop(4, 0), stop(5, 2)]),
    Object.freeze([stop(6, -3)]),
    Object.freeze([stop(7, 0), stop(8, 12), stop(9, 24), stop(10, 36)]),
  ]);
  let current = draft(text, 2);
  let desiredX;
  for (const [direction, caret] of [
    ["down", 5], ["down", 6], ["down", 8], ["up", 6], ["up", 5], ["up", 2],
  ]) {
    const next = move(current, lines, { direction, desiredX }, draft(text, caret), 13.5);
    current = next.draft;
    desiredX = next.desiredX;
  }
});

test("uses measured positions in a reversed run and breaks distance ties in input order", () => {
  const text = "Wi\nאבג";
  const lines = [
    [stop(0, -5), stop(1, 8), stop(2, 13)],
    [stop(6, -2), stop(5, 2), stop(4, 9), stop(3, 25)],
  ];
  move(draft(text, 1), lines, { direction: "down" }, draft(text, 4), 8);
  move(draft(text, 4), lines, { direction: "up" }, draft(text, 1), 9);
  move(draft(text, 1), lines, { direction: "down", desiredX: 0 }, draft(text, 6), 0);
  const reordered = [lines[0], lines[1].toReversed()];
  move(draft(text, 1), reordered, { direction: "down", desiredX: 0 }, draft(text, 5), 0);
});

test("wrap affinity selects the correct source line and travels with the destination", () => {
  const text = "abCD\nZ";
  const lines = [
    [stop(0, 0), stop(1, 9), stop(2, 18, "upstream")],
    [stop(2, 0, "downstream"), stop(3, 8), stop(4, 20)],
    [stop(5, 0), stop(6, 18)],
  ];
  const former = move(draft(text, 4), lines, { direction: "up" }, draft(text, 2), 20, "upstream");
  const latter = move(draft(text, 5), lines, { direction: "up" }, draft(text, 2), 0, "downstream");
  move(former.draft, lines, { direction: "down", affinity: former.affinity }, draft(text, 4), 18);
  move(latter.draft, lines, { direction: "down", affinity: latter.affinity }, draft(text, 5), 0);
  refuse(draft(text, 2), lines, { direction: "down" }, "INVALID_FOCUS");
});

test("one move can change only the side of a wrap, even in reversed visual order", () => {
  const text = "aב";
  const lines = [
    [stop(0, 0), stop(1, 10, "upstream")],
    [stop(2, 0), stop(1, 10, "downstream")],
  ];
  const original = draft(text, 0, 1);
  const down = { direction: "down", extend: true, affinity: "upstream" };
  const next = move(original, lines, down, original, 10, "downstream");
  const up = { direction: "up", extend: true, affinity: next.affinity };
  move(next.draft, lines, up, original, 10, "upstream");
});

test("keeps a goal through consecutive soft wraps and a hard break", () => {
  const text = "a😀b\r\nc";
  const lines = [
    [stop(0, 0), stop(1, 13, "upstream")],
    [stop(1, 0, "downstream"), stop(3, 7, "upstream")],
    [stop(3, 0, "downstream"), stop(4, 18)],
    [stop(6, 0), stop(7, 20)],
  ];
  let current = draft(text, 1);
  let affinity = "upstream";
  let desiredX;
  for (const [direction, caret, side] of [
    ["down", 3, "upstream"], ["down", 4, "none"], ["down", 7, "none"],
    ["up", 4, "none"], ["up", 3, "upstream"], ["up", 1, "upstream"],
  ]) {
    const options = { direction, affinity, desiredX, extend: true };
    const next = move(current, lines, options, draft(text, 1, caret), 13, side);
    current = next.draft;
    affinity = next.affinity;
    desiredX = next.desiredX;
  }
});

test("extends through the fixed anchor, then collapses to the new focus without extension", () => {
  const text = "A\nB\nC";
  const lines = [
    [stop(0, 0), stop(1, 8)],
    [stop(2, 0), stop(3, 8)],
    [stop(4, 0), stop(5, 8)],
  ];
  const up = { direction: "up", extend: true };
  const down = { direction: "down", extend: true };
  const first = move(draft(text, 3), lines, up, draft(text, 3, 1), 8);
  const back = move(first.draft, lines, down, draft(text, 3), 8);
  const last = move(back.draft, lines, down, draft(text, 3, 5), 8);
  move(last.draft, lines, { direction: "up" }, draft(text, 3), 8);
  assert.equal(replaceTextRange(first.draft, "!", 5).draft.text, "A!\nC");
});

test("crosses CRLF, CR and LF without normalizing text or splitting an emoji", () => {
  const text = "\r\n😀\rA\n";
  const lines = [
    [stop(0, 0)],
    [stop(2, 0), stop(4, 16)],
    [stop(5, 0), stop(6, 12)],
    [stop(7, 0)],
  ];
  move(draft(text, 0), lines, { direction: "down" }, draft(text, 2), 0);
  move(draft(text, 6), lines, { direction: "up" }, draft(text, 4), 12);
  move(draft(text, 6), lines, { direction: "down" }, draft(text, 7), 12);
  move(draft(text, 7), lines, { direction: "down", desiredX: 12 }, draft(text, 7), 12);
});

test("stays on the current stop at an outer edge, including an empty draft", () => {
  for (const direction of ["up", "down"]) {
    move(draft("", 0), [[stop(0, 2)]], { direction }, draft("", 0), 2);
    const original = draft("a", 1);
    move(original, [[stop(0, 0), stop(1, 3)]], { direction, desiredX: 0 }, original, 0);
  }
});

test("rejects surrogate splits at either endpoint and anywhere in the measurements", () => {
  const text = "A\nB\n😀";
  const lines = [[stop(0, 0), stop(1, 1)], [stop(2, 0), stop(3, 1)], [stop(4, 0), stop(6, 2)]];
  const down = { direction: "down" };
  for (const original of [draft(text, 5, 1), draft(text, 1, 5), draft(text, 5)]) {
    refuse(original, lines, down, "SURROGATE_SPLIT");
  }
  lines[2].splice(1, 0, stop(5, 1));
  refuse(draft(text, 1), lines, down, "SURROGATE_SPLIT");
  refuse(draft("a\ud800", 0), [[stop(0, 0), stop(2, 2)]], down, "INVALID_UTF16");
});

test("rejects malformed, sparse or inconsistent stops before any movement", () => {
  const original = draft("a\nb", 0);
  const down = { direction: "down" };
  const a = [stop(0, 0), stop(1, 5)];
  const b = [stop(2, 0), stop(3, 4)];
  for (const lines of [
    null, {}, [], [a], [a, []], [a, null], [a, , b], [a, [b[0], , b[1]]],
    [a, [b[0], b[0], b[1]]], [a, [b[1]]], [a, [b[0]]], [[...a, ...b]],
    [a, [stop(2, 0, "downstream"), b[1]]], [a, b, [b[1]]],
  ]) {
    refuse(original, lines, down, "INVALID_LINES");
  }
  for (const bad of [
    null, [], { offset: 2, x: 0 }, stop(2, 0, "left"), stop(-1, 1), stop(4, 1),
    stop(2.5, 3), stop("2", 0), stop(2, NaN), stop(2, Infinity), stop(2, "0"),
    stop(2, -1_000_001), Object.create(b[0]),
    { offset: 2, affinity: "none", get x() { assert.fail("read an accessor"); } },
  ]) {
    refuse(original, [a, [bad, b[1]]], down, "INVALID_LINES");
  }
  refuse(draft("ab", 0), [[a[0], a[0], b[0]]], down, "INVALID_LINES");
});

test("requires paired wrap sides, complete line spans and a measured selection", () => {
  const down = { direction: "down" };
  const a = stop(0, 0);
  const b = stop(2, 7);
  const end = stop(1, 4, "upstream");
  const start = stop(1, 0, "downstream");
  for (const lines of [
    [[a, end], [end, b]], [[a, start], [end, b]], [[a, end], [stop(1, 0), b]],
    [[a, stop(1, 1)], [start, b]], [[a, end, b]], [[a, end], [start], [start, b]],
    [[a], [b]], [[a, end], [a, start, b]],
  ]) {
    refuse(draft("ab", 0), lines, down, "INVALID_LINES");
  }
  const splitCRLF = [[a, stop(1, 2)], [b], [stop(3, 0), stop(4, 1)]];
  refuse(draft("a\r\nb", 0), splitCRLF, down, "INVALID_LINES");
  refuse(draft("ab", 1), [[a, b]], down, "INVALID_FOCUS");
  refuse(draft("ab", 1, 2), [[a, b]], down, "INVALID_ANCHOR");
});

test("validates drafts, selection endpoints, movement options and fixture bounds", () => {
  const down = { direction: "down" };
  const original = draft("a", 0);
  const lines = [[stop(0, 0), stop(1, 1)]];
  for (const bad of [null, 42, draft(false, 0)]) refuse(bad, lines, down, "INVALID_DRAFT");
  for (const bad of [draft("a", -1), draft("a", 0, 2), draft("a", 0.5), { text: "a" }]) {
    refuse(bad, lines, down, "INVALID_RANGE");
  }
  refuse(original, lines, null, "INVALID_OPTIONS");
  refuse(original, lines, { direction: "left" }, "INVALID_DIRECTION");
  refuse(original, lines, { ...down, extend: 1 }, "INVALID_EXTEND");
  refuse(original, lines, { ...down, affinity: "upstream" }, "INVALID_FOCUS");
  for (const desiredX of [NaN, Infinity, 1_000_001, null, "0"]) {
    refuse(original, lines, { ...down, desiredX }, "INVALID_DESIRED_X");
  }
  const limit = draft("a".repeat(4096), 0);
  move(limit, [[stop(0, -1_000_000), stop(4096, 1_000_000)]], down, limit, -1_000_000);
  refuse(draft("a".repeat(4097), 0), lines, down, "DRAFT_TOO_LONG");
});
