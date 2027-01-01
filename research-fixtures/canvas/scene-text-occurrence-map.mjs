function unchanged(draft, error) {
  const copy = draft !== null && typeof draft === "object" ? { ...draft } : draft;
  return { ok: false, draft: copy, matches: [], selection: null, error };
}

function isSurrogatePairBoundary(text, offset) {
  if (offset <= 0 || offset >= text.length) return false;
  const previous = text.charCodeAt(offset - 1);
  const next = text.charCodeAt(offset);
  return previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
}

function mapEndpoint(offset, matches, replacementLength) {
  let shift = 0;
  for (const [start, end] of matches) {
    if (offset < start) break;
    const proposedStart = start + shift;
    if (offset === start) return proposedStart;
    if (offset < end) return proposedStart + replacementLength;
    shift += replacementLength - (end - start);
  }
  return offset + shift;
}

/**
 * Preview literal, case-sensitive, nonoverlapping replacement matches in a
 * single text draft. Ranges and selection offsets use UTF-16 indices, like
 * replaceTextRange. The input draft is never mutated.
 */
export function previewTextOccurrenceMap(draft, query, replacement, maxDraftLength) {
  if (draft === null || typeof draft !== "object" || typeof draft.text !== "string") {
    return unchanged(draft, "INVALID_DRAFT");
  }
  if (typeof query !== "string" || query.length === 0) return unchanged(draft, "INVALID_QUERY");
  if (typeof replacement !== "string") return unchanged(draft, "INVALID_REPLACEMENT");
  if (!Number.isInteger(maxDraftLength) || maxDraftLength < 0) {
    return unchanged(draft, "INVALID_BUDGET");
  }

  const { text, selectionStart: start, selectionEnd: end } = draft;
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 || end < 0 || start > text.length || end > text.length ||
    isSurrogatePairBoundary(text, start) || isSurrogatePairBoundary(text, end)
  ) {
    return unchanged(draft, "INVALID_RANGE");
  }

  const matches = [];
  for (let at = text.indexOf(query); at !== -1; at = text.indexOf(query, at + query.length)) {
    if (isSurrogatePairBoundary(text, at) || isSurrogatePairBoundary(text, at + query.length)) {
      return unchanged(draft, "SURROGATE_SPLIT");
    }
    matches.push([at, at + query.length]);
  }

  const outputLength = text.length + matches.length * (replacement.length - query.length);
  if (outputLength > maxDraftLength) return unchanged(draft, "DRAFT_TOO_LONG");

  let cursor = 0;
  let nextText = "";
  for (const [matchStart, matchEnd] of matches) {
    nextText += text.slice(cursor, matchStart) + replacement;
    cursor = matchEnd;
  }
  nextText += text.slice(cursor);

  const selection = {
    start: mapEndpoint(start, matches, replacement.length),
    end: mapEndpoint(end, matches, replacement.length),
  };
  return {
    ok: true,
    draft: { ...draft, text: nextText, selectionStart: selection.start, selectionEnd: selection.end },
    matches,
    selection,
  };
}
