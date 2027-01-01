import test from "node:test";
import assert from "node:assert/strict";
import { previewTextBlockIndent } from "./scene-text-block-indent.mjs";
import { replaceTextRange } from "./scene-text-range-edit.mjs";

const draft = (text, selectionStart, selectionEnd = selectionStart, extra = {}) =>
  Object.freeze({ text, selectionStart, selectionEnd, ...extra });

function checkPreview(original, direction, unit, expected, lineStarts) {
  const result = previewTextBlockIndent(original, direction, unit, expected.text.length);
  assert.deepEqual(result, {
    ok: true,
    draft: expected,
    caret: expected.selectionEnd,
    lineStarts,
  });
  assert.notEqual(result.draft, original);
}

function checkFailure(original, direction, unit, budget, error) {
  const result = previewTextBlockIndent(original, direction, unit, budget);
  assert.deepEqual(result, { ok: false, draft: original, caret: null, error });
  if (original && typeof original === "object") assert.notEqual(result.draft, original);
}

test("indents only the caret line and keeps sticky note metadata", () => {
  const note = { kind: "sticky", id: "note-1" };
  for (const caret of [6, 8, 10]) {
    checkPreview(
      draft("first\nnext\nlast", caret, caret, note), "indent", "  ",
      draft("first\n  next\nlast", caret + 2, caret + 2, note), [6],
    );
  }
});

test("excludes a line starting at the high endpoint in either direction", () => {
  const text = "zero\none\ntwo\nthree";
  const indented = "zero\n  one\n  two\nthree";
  checkPreview(draft(text, 6, 13), "indent", "  ", draft(indented, 8, 17), [5, 9]);
  checkPreview(draft(text, 13, 6), "indent", "  ", draft(indented, 17, 8), [5, 9]);
  checkPreview(draft(indented, 17, 8), "outdent", "  ", draft(text, 13, 6), [5, 11]);
});

test("distinguishes an empty final line from a selection ending there", () => {
  checkPreview(draft("", 0), "indent", "\t", draft("\t", 1), [0]);
  checkPreview(draft("\t", 1), "outdent", "\t", draft("", 0), [0]);
  checkPreview(draft("a\n", 2), "indent", "\t", draft("a\n\t", 3), [2]);
  checkPreview(draft("a\n", 0, 2), "indent", "\t", draft("\ta\n", 1, 3), [0]);
});

test("preserves mixed breaks and includes selected empty lines without splitting CRLF", () => {
  const text = "ab\r\n\r\ncd\re\n";
  checkPreview(
    draft(text, 11, 3), "indent", "\t",
    draft("\tab\r\n\t\r\n\tcd\r\te\n", 15, 4), [0, 4, 6, 9],
  );
  checkPreview(draft("a\r\nb", 2), "indent", " ", draft(" a\r\nb", 3), [0]);
  checkPreview(draft("a\r\nb", 3), "indent", " ", draft("a\r\n b", 4), [3]);
  checkPreview(draft("a\r\nb", 1, 3), "indent", " ", draft(" a\r\nb", 2, 4), [0]);
});

test("outdent removes one exact unit and leaves other indentation intact", () => {
  const text = "  a\n\tb\n c\n    d\n \te";
  checkPreview(
    draft(text, 19, 1), "outdent", "  ",
    draft("a\n\tb\n c\n  d\n \te", 15, 0), [0, 4, 7, 10, 16],
  );
  checkPreview(draft(text, 0, 4), "outdent", "\t", draft(text, 0, 4), [0]);
  checkPreview(draft(text, 4, 7), "outdent", "\t", draft("  a\nb\n c\n    d\n \te", 4, 6), [4]);
});

test("clamps endpoints inside deleted prefixes and shifts surviving content", () => {
  checkPreview(draft("  a\r\n  z", 6, 1), "outdent", "  ", draft("a\r\nz", 3, 0), [0, 5]);
  checkPreview(draft("  x", 0, 2), "outdent", "  ", draft("x", 0), [0]);
  checkPreview(draft("  x", 1), "outdent", "  ", draft("x", 0), [0]);
  checkPreview(draft("  x", 3), "outdent", "  ", draft("x", 1), [0]);
});

test("uses the complete UTF-16 result length and refuses partial previews", () => {
  const original = draft("😀\nx", 2, 4);
  checkPreview(original, "indent", "\t", draft("\t😀\n\tx", 3, 6), [0, 3]);
  checkFailure(original, "indent", "\t", 5, "DRAFT_TOO_LONG");
  checkFailure(draft("\t😀\n\tx", 3, 6), "outdent", "\t", 3, "DRAFT_TOO_LONG");
  checkFailure(draft("x", 1), "outdent", " ", 0, "DRAFT_TOO_LONG");
});

test("range replacement preserves the new prefix and the excluded next line", () => {
  const original = draft("A\n😀!\nZ", 6, 2);
  const preview = previewTextBlockIndent(original, "indent", "  ", 9);
  assert.deepEqual(preview.draft, draft("A\n  😀!\nZ", 8, 4));
  const replacement = replaceTextRange(preview.draft, "ok\n", 8);
  assert.deepEqual(replacement.draft, draft("A\n  ok\nZ", 7));
});

test("rejects either endpoint inside an emoji and keeps valid combining boundaries", () => {
  for (const [start, end] of [[2, 3], [4, 2], [2, 2]]) {
    checkFailure(draft("A😀B", start, end), "indent", " ", 10, "SURROGATE_SPLIT");
  }
  checkPreview(draft("e\u0301", 1), "indent", " ", draft(" e\u0301", 2), [0]);
});

test("rejects invalid drafts, offsets, directions, indentation units and budgets", () => {
  const valid = draft("abc", 1);
  for (const value of [null, 42, draft(123, 0)]) {
    checkFailure(value, "indent", " ", 10, "INVALID_DRAFT");
  }
  for (const value of [draft("abc", -1), draft("abc", 0, 4), draft("abc", 1.5), { text: "" }]) {
    checkFailure(value, "outdent", " ", 10, "INVALID_RANGE");
  }
  checkFailure(valid, "sideways", " ", 10, "INVALID_DIRECTION");
  for (const unit of [null, 4, "", "x", " \n", "\r", "\t\u00a0"]) {
    checkFailure(valid, "indent", unit, 10, "INVALID_UNIT");
  }
  for (const budget of [-1, 1.5, Infinity, "4", undefined]) {
    checkFailure(valid, "indent", " ", budget, "INVALID_BUDGET");
  }
});

test("two indents then two outdents restore every valid selection and its direction", () => {
  const text = "😀\r\n\tb\n\n c\r";
  const boundaries = [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  for (const start of boundaries) {
    for (const end of boundaries) {
      const original = draft(text, start, end, { kind: "text" });
      let current = original;
      for (const direction of ["indent", "indent", "outdent", "outdent"]) {
        const result = previewTextBlockIndent(current, direction, " \t", 64);
        assert.equal(result.ok, true);
        current = result.draft;
      }
      assert.deepEqual(current, original);
    }
  }
});
