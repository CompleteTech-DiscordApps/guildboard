function unchanged(draft, error) {
  const preview = draft !== null && typeof draft === "object" ? { ...draft } : draft;
  return { ok: false, draft: preview, caret: null, error };
}

function validOffset(text, offset, graphemeSegmenter) {
  if (!Number.isInteger(offset) || offset < 0 || offset > text.length) return false;
  if (offset === 0 || offset === text.length) return true;
  for (const part of graphemeSegmenter.segment(text)) {
    if (part.index === offset || part.index + part.segment.length === offset) return true;
  }
  return false;
}

function movementBoundary(text, offset, direction, wordSegmenter) {
  const words = [];
  for (const part of wordSegmenter.segment(text)) {
    if (part.isWordLike) words.push({ start: part.index, end: part.index + part.segment.length });
  }

  if (direction === "forward") {
    return words.find((word) => word.end > offset)?.end ?? text.length;
  }
  for (let index = words.length - 1; index >= 0; index -= 1) {
    if (words[index].start < offset) return words[index].start;
  }
  return 0;
}

/**
 * Preview one logical word movement in a draft whose offsets are UTF-16 indexes.
 * selectionStart is the fixed anchor and selectionEnd is the moving focus.
 */
export function moveTextByWord(draft, options = {}) {
  if (draft === null || typeof draft !== "object" || typeof draft.text !== "string") {
    return unchanged(draft, "INVALID_DRAFT");
  }
  if (options === null || typeof options !== "object") return unchanged(draft, "INVALID_OPTIONS");
  const { locale, direction, extend = false } = options;
  if (typeof locale !== "string" || locale.length === 0) {
    return unchanged(draft, "INVALID_LOCALE");
  }
  if (direction !== "forward" && direction !== "backward") {
    return unchanged(draft, "INVALID_DIRECTION");
  }
  if (typeof extend !== "boolean") return unchanged(draft, "INVALID_EXTEND");

  const { text, selectionStart: anchor, selectionEnd: focus } = draft;
  let graphemeSegmenter;
  let wordSegmenter;
  try {
    graphemeSegmenter = new Intl.Segmenter(locale, { granularity: "grapheme" });
    wordSegmenter = new Intl.Segmenter(locale, { granularity: "word" });
  } catch (error) {
    if (error instanceof RangeError) return unchanged(draft, "INVALID_LOCALE");
    throw error;
  }
  if (!validOffset(text, anchor, graphemeSegmenter) || !validOffset(text, focus, graphemeSegmenter)) {
    return unchanged(draft, "INVALID_RANGE");
  }

  const current = extend
    ? focus
    : anchor === focus
      ? focus
      : direction === "forward"
        ? Math.max(anchor, focus)
        : Math.min(anchor, focus);
  const caret = movementBoundary(text, current, direction, wordSegmenter);
  const next = extend
    ? { ...draft, selectionStart: anchor, selectionEnd: caret }
    : { ...draft, selectionStart: caret, selectionEnd: caret };

  return { ok: true, draft: next, caret };
}
