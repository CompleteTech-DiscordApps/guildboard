import test from "node:test";
import assert from "node:assert/strict";
import { fitPlainText, TEXT_FIT_MAX_CODE_UNITS } from "./text-fit.mjs";

const chars = (text) => (value) => [...value].length * text;
const options = (overrides = {}) => ({
  width: 4,
  height: 40,
  lineHeight: 10,
  padding: 0,
  measureText: chars(1),
  ...overrides,
});
const slices = (fit) => fit.lines.map(({ start, end }) => fit.text.slice(start, end));

test("wraps at grapheme boundaries and preserves combining marks and emoji sequences", () => {
  const text = "A e\u0301 👩‍👩‍👧‍👦 Z";
  const fit = fitPlainText(text, options({ width: 4, measureText: (value) => [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value)].length }));
  assert.equal(fit.text, text);
  assert.deepEqual(slices(fit), ["A e\u0301 ", "👩‍👩‍👧‍👦 Z"]);
  for (const line of fit.lines) {
    const content = text.slice(line.start, line.end).replace(/\s+$/, "");
    assert.ok(!content.endsWith("\u200d"));
  }
  assert.equal(fit.overflow, false);
});

test("keeps explicit newlines and blank lines in original source ranges", () => {
  const text = "aa\n\nb";
  const fit = fitPlainText(text, options({ width: 4, height: 40 }));
  assert.deepEqual(slices(fit), ["aa\n", "\n", "b"]);
  assert.equal(fit.lines.map(({ start, end }) => text.slice(start, end)).join(""), text);
  assert.equal(fit.overflow, false);
});

test("reports overflow when a trailing newline needs another line", () => {
  const fit = fitPlainText("a\n", options({ width: 4, height: 10 }));
  assert.deepEqual(slices(fit), ["a\n"]);
  assert.equal(fit.overflow, true);
});

test("narrow boxes keep a whole grapheme visible and report overflow", () => {
  const text = "🙂x";
  const fit = fitPlainText(text, options({ width: 1, height: 10, measureText: (value) => value.length }));
  assert.deepEqual(slices(fit), ["🙂"]);
  assert.equal(fit.overflow, true);
});

test("exact width and height fits do not report overflow", () => {
  const text = "abcd\nefgh";
  const fit = fitPlainText(text, options({ width: 4, height: 20 }));
  assert.deepEqual(slices(fit), ["abcd\n", "efgh"]);
  assert.equal(fit.overflow, false);
});

test("rejects invalid measurement results without exposing partial ranges", () => {
  for (const measureText of [() => Number.NaN, () => Infinity, () => -1, () => { throw Error("bad font"); }]) {
    const fit = fitPlainText("abc", options({ measureText }));
    assert.deepEqual(fit.lines, []);
    assert.equal(fit.overflow, true);
    assert.equal(fit.text, "abc");
  }
});

test("bounds measurement calls at the existing text limit and preserves the full value", () => {
  const text = "x".repeat(TEXT_FIT_MAX_CODE_UNITS + 100);
  let calls = 0;
  const fit = fitPlainText(text, options({ width: 1, height: 100_000, measureText: (value) => { calls++; return value.length; } }));
  assert.equal(fit.text, text);
  assert.equal(fit.overflow, true);
  assert.ok(calls <= 2 * TEXT_FIT_MAX_CODE_UNITS);
  assert.ok(calls > TEXT_FIT_MAX_CODE_UNITS);
  assert.equal(fit.lines.map(({ start, end }) => end - start).reduce((sum, n) => sum + n, 0), TEXT_FIT_MAX_CODE_UNITS);
});

test("validates box dimensions and measurement function", () => {
  for (const patch of [{ width: NaN }, { height: Infinity }, { lineHeight: 0 }, { padding: -1 }, { measureText: null }]) {
    assert.throws(() => fitPlainText("x", options(patch)), TypeError);
  }
});
