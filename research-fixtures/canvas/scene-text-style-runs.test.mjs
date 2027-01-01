import test from "node:test";
import assert from "node:assert/strict";
import { replaceTextRangeWithStyleRuns } from "./scene-text-style-runs.mjs";

const styleA = { token: "ink", meta: { emphasis: ["soft"] } };
const styleB = { token: "chalk", meta: { emphasis: [] } };
const draft = (text, selectionStart, selectionEnd, styleRuns, extra = {}) => ({
  text,
  selectionStart,
  selectionEnd,
  styleRuns,
  ...extra,
});

test("deletes across styles and merges equal surviving spans", () => {
  const source = draft("abcdef", 1, 5, [
    { start: 0, end: 2, style: styleA },
    { start: 2, end: 4, style: styleB },
    { start: 4, end: 6, style: { meta: { emphasis: ["soft"] }, token: "ink" } },
  ]);

  const result = replaceTextRangeWithStyleRuns(source, "", { token: "unused" }, 8);

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "af");
  assert.deepEqual(result.draft.styleRuns, [{ start: 0, end: 2, style: styleA }]);
  assert.equal(result.caret, 1);
  assert.deepEqual(source.text, "abcdef");
});

test("uses ordered bounds for a reversed range and the explicit typing style", () => {
  const result = replaceTextRangeWithStyleRuns(
    draft("abcdef", 5, 2, [
      { start: 0, end: 2, style: styleA },
      { start: 2, end: 6, style: styleB },
    ]),
    "XY",
    { token: "type", meta: { source: "fixture" } },
    10,
  );

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "abXYf");
  assert.deepEqual(result.draft.styleRuns, [
    { start: 0, end: 2, style: styleA },
    { start: 2, end: 4, style: { token: "type", meta: { source: "fixture" } } },
    { start: 4, end: 5, style: styleB },
  ]);
});

test("empty text has complete empty coverage and accepts an empty edit", () => {
  const result = replaceTextRangeWithStyleRuns(draft("", 0, 0, []), "", styleA, 0);

  assert.equal(result.ok, true);
  assert.deepEqual(result.draft.styleRuns, []);
  assert.equal(result.draft.text, "");
});

test("insertion at a run boundary keeps both neighboring styles", () => {
  const result = replaceTextRangeWithStyleRuns(
    draft("abcd", 2, 2, [
      { start: 0, end: 2, style: styleA },
      { start: 2, end: 4, style: styleB },
    ]),
    "!",
    { token: "typed" },
    8,
  );

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "ab!cd");
  assert.deepEqual(result.draft.styleRuns, [
    { start: 0, end: 2, style: styleA },
    { start: 2, end: 3, style: { token: "typed" } },
    { start: 3, end: 5, style: styleB },
  ]);
});

test("insertion after an emoji shifts UTF-16 run offsets by actual replacement length", () => {
  const result = replaceTextRangeWithStyleRuns(
    draft("A😀B", 3, 3, [
      { start: 0, end: 3, style: styleA },
      { start: 3, end: 4, style: styleB },
    ]),
    "!?",
    { token: "typed" },
    8,
  );

  assert.equal(result.ok, true);
  assert.equal(result.draft.text, "A😀!?B");
  assert.deepEqual(result.draft.styleRuns, [
    { start: 0, end: 3, style: styleA },
    { start: 3, end: 5, style: { token: "typed" } },
    { start: 5, end: 6, style: styleB },
  ]);
});

test("rejects deletion that would join differently styled surrogate halves", () => {
  const source = draft("\ud83dX\ude00", 1, 2, [
    { start: 0, end: 1, style: styleA },
    { start: 1, end: 2, style: styleB },
    { start: 2, end: 3, style: { token: "tail" } },
  ]);

  const result = replaceTextRangeWithStyleRuns(source, "", styleA, 8);

  assert.equal(result.ok, false);
  assert.equal(result.error, "SURROGATE_SPLIT");
  assert.deepEqual(result.draft, source);
  assert.equal(result.caret, null);
});

test("rejects insertion that joins an existing high surrogate to a low surrogate", () => {
  const source = draft("\ud83d", 1, 1, [
    { start: 0, end: 1, style: styleA },
  ]);

  const result = replaceTextRangeWithStyleRuns(source, "\ude00", styleB, 8);

  assert.equal(result.ok, false);
  assert.equal(result.error, "SURROGATE_SPLIT");
  assert.deepEqual(result.draft, source);
  assert.equal(result.caret, null);
});

test("rejects sparse and augmented style arrays in either run order", () => {
  const sparse = Array(1);
  const ink = ["ink"];
  for (const styles of [[sparse, ink], [ink, sparse]]) {
    const source = draft("ab", 1, 1, styles.map((style, index) => ({
      start: index,
      end: index + 1,
      style,
    })));
    const result = replaceTextRangeWithStyleRuns(source, "", styleA, 8);

    assert.equal(result.ok, false);
    assert.equal(result.error, "INVALID_STYLE_RUNS");
    assert.deepEqual(result.draft, source);
  }

  const augmented = ["ink"];
  augmented.extra = "not JSON";
  const augmentedResult = replaceTextRangeWithStyleRuns(
    draft("a", 0, 0, [{ start: 0, end: 1, style: augmented }]), "", styleA, 8,
  );
  assert.equal(augmentedResult.ok, false);
  assert.equal(augmentedResult.error, "INVALID_STYLE_RUNS");
});

test("nested style metadata is isolated from input and returned draft", () => {
  const typingStyle = { token: "typed", meta: { tags: ["original"] } };
  const source = draft("ab", 1, 1, [{ start: 0, end: 2, style: styleA }]);
  const result = replaceTextRangeWithStyleRuns(source, "X", typingStyle, 5);

  assert.equal(result.ok, true);
  assert.notEqual(result.draft.styleRuns[0].style, source.styleRuns[0].style);
  assert.notEqual(result.draft.styleRuns[1].style, typingStyle);
  assert.notEqual(result.draft.styleRuns[1].style.meta, typingStyle.meta);
  result.draft.styleRuns[1].style.meta.tags.push("result");
  result.draft.styleRuns[0].style.meta.emphasis.push("result");
  assert.deepEqual(typingStyle.meta.tags, ["original"]);
  assert.deepEqual(source.styleRuns[0].style.meta.emphasis, ["soft"]);
});

test("rejects invalid coverage, split surrogate boundaries, and excessive fragmentation unchanged", () => {
  const incomplete = draft("abc", 1, 2, [{ start: 0, end: 2, style: styleA }]);
  const invalid = replaceTextRangeWithStyleRuns(incomplete, "x", styleB, 8);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error, "INVALID_STYLE_RUNS");
  assert.deepEqual(invalid.draft, incomplete);
  assert.notEqual(invalid.draft, incomplete);

  const splitRuns = draft("😀", 0, 0, [
    { start: 0, end: 1, style: styleA },
    { start: 1, end: 2, style: styleB },
  ]);
  const splitRunBoundary = replaceTextRangeWithStyleRuns(splitRuns, "x", styleA, 8);
  assert.equal(splitRunBoundary.ok, false);
  assert.equal(splitRunBoundary.error, "INVALID_STYLE_RUNS");
  assert.deepEqual(splitRunBoundary.draft, splitRuns);

  const emoji = draft("A😀B", 2, 3, [
    { start: 0, end: 1, style: styleA },
    { start: 1, end: 3, style: styleB },
    { start: 3, end: 4, style: styleA },
  ]);
  const split = replaceTextRangeWithStyleRuns(emoji, "x", styleB, 10);
  assert.equal(split.ok, false);
  assert.equal(split.error, "SURROGATE_SPLIT");
  assert.deepEqual(split.draft, emoji);

  const fragmented = draft("ab", 1, 1, [
    { start: 0, end: 1, style: styleA },
    { start: 1, end: 2, style: styleB },
  ]);
  const tooMany = replaceTextRangeWithStyleRuns(fragmented, "x", styleA, 8, 1);
  assert.equal(tooMany.ok, false);
  assert.equal(tooMany.error, "STYLE_RUNS_TOO_FRAGMENTED");
  assert.deepEqual(tooMany.draft, fragmented);
});
