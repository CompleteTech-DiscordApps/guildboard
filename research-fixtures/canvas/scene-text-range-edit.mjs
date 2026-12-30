function unchanged(draft, error) {
  const copy = draft !== null && typeof draft === "object" ? { ...draft } : draft;
  return { ok: false, draft: copy, caret: null, error };
}

function isSurrogatePairBoundary(text, offset) {
  if (offset <= 0 || offset >= text.length) return false;
  const previous = text.charCodeAt(offset - 1);
  const next = text.charCodeAt(offset);
  return previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
}

/**
 * Replace the draft's selected UTF-16 range, returning a new draft and caret.
 * Invalid requests return an unchanged shallow copy and never mutate `draft`.
 */
export function replaceTextRange(draft, replacement, maxDraftLength) {
  if (draft === null || typeof draft !== "object" || typeof draft.text !== "string") {
    return unchanged(draft, "INVALID_DRAFT");
  }
  if (typeof replacement !== "string") return unchanged(draft, "INVALID_REPLACEMENT");
  if (!Number.isInteger(maxDraftLength) || maxDraftLength < 0) {
    return unchanged(draft, "INVALID_BUDGET");
  }

  const { selectionStart: start, selectionEnd: end, text } = draft;
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end < 0 ||
    start > text.length ||
    end > text.length
  ) {
    return unchanged(draft, "INVALID_RANGE");
  }
  if (isSurrogatePairBoundary(text, start) || isSurrogatePairBoundary(text, end)) {
    return unchanged(draft, "SURROGATE_SPLIT");
  }

  const rangeStart = Math.min(start, end);
  const rangeEnd = Math.max(start, end);
  const nextText = text.slice(0, rangeStart) + replacement + text.slice(rangeEnd);
  if (nextText.length > maxDraftLength) return unchanged(draft, "DRAFT_TOO_LONG");

  const caret = rangeStart + replacement.length;
  return {
    ok: true,
    draft: { ...draft, text: nextText, selectionStart: caret, selectionEnd: caret },
    caret,
  };
}
