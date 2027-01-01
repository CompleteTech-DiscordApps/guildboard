function unchanged(draft, error) {
  const copy = draft !== null && typeof draft === "object" ? { ...draft } : draft;
  return { ok: false, draft: copy, caret: null, error };
}

function selectedLineStarts(text, low, high) {
  // Always include the line containing low, even for a caret at the end of
  // the draft. Subsequent lines belong to the half-open selection only.
  const starts = [0];
  for (const match of text.matchAll(/\r\n|[\r\n]/g)) {
    const next = match.index + match[0].length;
    if (next <= low) starts[0] = next;
    else if (next < high) starts.push(next);
    else break;
  }
  return starts;
}

/**
 * Preview "indent" or "outdent" on a text or sticky note draft. The unit is
 * a nonempty string of spaces and tabs. Outdent removes one exact match.
 * lineStarts lists the selected lines' original UTF-16 offsets, including
 * lines whose prefixes didn't match. selectionEnd remains the moving caret.
 */
export function previewTextBlockIndent(draft, direction, unit, maxDraftLength) {
  if (draft === null || typeof draft !== "object" || typeof draft.text !== "string") {
    return unchanged(draft, "INVALID_DRAFT");
  }
  if (direction !== "indent" && direction !== "outdent") {
    return unchanged(draft, "INVALID_DIRECTION");
  }
  if (typeof unit !== "string" || unit.length === 0 || /[^ \t]/.test(unit)) {
    return unchanged(draft, "INVALID_UNIT");
  }
  if (!Number.isInteger(maxDraftLength) || maxDraftLength < 0) {
    return unchanged(draft, "INVALID_BUDGET");
  }

  const { text, selectionStart: anchor, selectionEnd: focus } = draft;
  const offsets = [anchor, focus];
  if (offsets.some(offset => !Number.isInteger(offset) || offset < 0 || offset > text.length)) {
    return unchanged(draft, "INVALID_RANGE");
  }
  // A two-unit code point starting just before an endpoint straddles it.
  if (offsets.some(offset => text.codePointAt(offset - 1) > 0xffff)) {
    return unchanged(draft, "SURROGATE_SPLIT");
  }

  const lineStarts = selectedLineStarts(text, Math.min(anchor, focus), Math.max(anchor, focus));
  const indent = direction === "indent";
  const edits = indent ? lineStarts : lineStarts.filter(start => text.startsWith(unit, start));
  const prefix = indent ? unit : "";
  const removed = indent ? 0 : unit.length;
  const delta = prefix.length - removed;
  if (text.length + edits.length * delta > maxDraftLength) {
    return unchanged(draft, "DRAFT_TOO_LONG");
  }

  function mapOffset(offset) {
    let shift = 0;
    for (const start of edits) {
      if (start > offset) break;
      if (offset < start + removed) return start + shift;
      shift += delta;
    }
    return offset + shift;
  }

  let nextText = "";
  let cursor = 0;
  for (const start of edits) {
    nextText += text.slice(cursor, start) + prefix;
    cursor = start + removed;
  }
  nextText += text.slice(cursor);

  const caret = mapOffset(focus);
  return {
    ok: true,
    draft: { ...draft, text: nextText, selectionStart: mapOffset(anchor), selectionEnd: caret },
    caret,
    lineStarts,
  };
}
