import test from "node:test";
import assert from "node:assert/strict";
import { moveTextByWord } from "./scene-text-word-navigation.mjs";
import { replaceTextRange } from "./scene-text-range-edit.mjs";

const draft = (text, selectionStart, selectionEnd, extra = {}) => ({
  text,
  selectionStart,
  selectionEnd,
  ...extra,
});

const move = (text, start, end, direction, options = {}) =>
  moveTextByWord(draft(text, start, end), { locale: "en", direction, ...options });

test("moves over words and whitespace/punctuation runs in either logical direction", () => {
  const text = "alpha,  beta!";
  assert.equal(move(text, 0, 0, "forward").caret, 5);
  assert.equal(move(text, 5, 5, "forward").caret, 12);
  assert.equal(move(text, text.length, text.length, "backward").caret, 8);
  assert.equal(move(text, 9, 9, "backward").caret, 8);
});

test("extends from a stable anchor, then reverses through the same anchor", () => {
  const text = "one two three";
  const first = move(text, 1, 1, "forward", { extend: true });
  assert.deepEqual(first.draft, draft(text, 1, 3));
  const reversed = moveTextByWord(first.draft, {
    locale: "en",
    direction: "backward",
    extend: true,
  });
  assert.deepEqual(reversed.draft, draft(text, 1, 0));
  const beyond = moveTextByWord(reversed.draft, {
    locale: "en",
    direction: "forward",
    extend: true,
  });
  assert.deepEqual(beyond.draft, draft(text, 1, 3));
});

test("collapses an existing selection to the direction edge before moving", () => {
  assert.deepEqual(move("one two three", 2, 7, "forward").draft, draft("one two three", 13, 13));
  assert.deepEqual(move("one two three", 2, 7, "backward").draft, draft("one two three", 0, 0));
  assert.deepEqual(move("one two three", 7, 2, "forward").draft, draft("one two three", 13, 13));
});

test("uses UTF-16 offsets safely with combining marks, emoji sequences and CJK", () => {
  const combined = "e\u0301lan next";
  assert.equal(move(combined, 0, 0, "forward").caret, 5);
  const emoji = "go 👩‍👩‍👧‍👦 now";
  assert.equal(move(emoji, 3, 3, "forward").caret, emoji.length);
  const insideEmoji = emoji.indexOf("👩") + 1;
  assert.equal(move(emoji, insideEmoji, insideEmoji, "forward").error, "INVALID_RANGE");
  const cjk = "中文测试 next";
  const cjkNext = new Intl.Segmenter("zh", { granularity: "word" });
  const firstWord = [...cjkNext.segment(cjk)].find((part) => part.isWordLike);
  assert.equal(move(cjk, 0, 0, "forward", { locale: "zh" }).caret, firstWord.segment.length);
});

test("handles empty drafts and both boundaries", () => {
  assert.equal(move("", 0, 0, "forward").caret, 0);
  assert.equal(move("", 0, 0, "backward").caret, 0);
  assert.equal(move("word", 0, 0, "backward").caret, 0);
  assert.equal(move("word", 4, 4, "forward").caret, 4);
});

test("refuses missing selection offsets, out-of-range offsets and grapheme splits", () => {
  for (const candidate of [
    draft("word", -1, 2),
    draft("word", 1.5, 2),
    draft("word", 1, 5),
    draft("A😀B", 2, 3),
    { text: "word", selectionEnd: 2 },
  ]) {
    const result = moveTextByWord(candidate, { locale: "en", direction: "forward" });
    assert.equal(result.ok, false);
    assert.equal(result.error, "INVALID_RANGE");
  }
});

test("refuses invalid locale, direction and extension options", () => {
  const original = draft("one two", 0, 0);
  for (const [options, error] of [
    [{ direction: "forward" }, "INVALID_LOCALE"],
    [{ locale: "en", direction: "sideways" }, "INVALID_DIRECTION"],
    [{ locale: "en", direction: "forward", extend: "yes" }, "INVALID_EXTEND"],
    [{ locale: "not_a_locale", direction: "forward" }, "INVALID_LOCALE"],
  ]) {
    assert.equal(moveTextByWord(original, options).error, error);
  }
});

test("keeps frozen source data unchanged and returns detached previews", () => {
  const original = Object.freeze(draft("one two", 0, 0, { id: "text-1" }));
  const result = moveTextByWord(original, { locale: "en", direction: "forward" });

  assert.equal(result.ok, true);
  assert.notEqual(result.draft, original);
  assert.deepEqual(original, draft("one two", 0, 0, { id: "text-1" }));
  assert.deepEqual(result.draft, draft("one two", 3, 3, { id: "text-1" }));
});

test("replacement affects exactly the previewed selected range", () => {
  const original = draft("one,  two three", 0, 0);
  const preview = moveTextByWord(original, {
    locale: "en",
    direction: "forward",
    extend: true,
  });
  const selected = preview.draft.text.slice(
    Math.min(preview.draft.selectionStart, preview.draft.selectionEnd),
    Math.max(preview.draft.selectionStart, preview.draft.selectionEnd),
  );
  assert.equal(selected, "one");

  const replaced = replaceTextRange(preview.draft, "ONE", 32);
  assert.equal(replaced.ok, true);
  assert.equal(replaced.draft.text, "ONE,  two three");
});
