import { CaretMapError, caretToSegment } from "./caret-map.mjs";

function validIdentity(id) {
  return (typeof id === "string" && id.length > 0) || (Number.isSafeInteger(id) && id >= 0);
}

function project({ offset, lineIndex }, oldLines, { metrics, view }) {
  let first;
  try {
    first = caretToSegment(metrics, { offset }, view);
  } catch (error) {
    // The old caret is valid and the text is identical. Only the new runs
    // can have removed this stop. Malformed metrics and views still throw.
    if (error instanceof CaretMapError && error.code === "INVALID_CARET") return null;
    throw error;
  }

  // A hard break consumes a code unit, so only a soft wrap shares an offset.
  if (oldLines[lineIndex - 1]?.end !== offset) return first;
  const last = metrics.lines.findLastIndex(line => line.start === offset);
  if (last <= first.lineIndex) return first;

  // Keep the downstream edge even if empty lines were added at the wrap.
  // For a stop between the two edges, keep its position among shared stops.
  let target = last;
  if (oldLines[lineIndex + 1]?.start === offset) {
    const oldFirst = oldLines.findIndex(line => line.end === offset);
    target = Math.min(last, first.lineIndex + (lineIndex - oldFirst));
  }
  return caretToSegment(metrics, { offset, lineIndex: target }, view);
}

/**
 * Reflow the previous draft's directional UTF-16 selection. Both layouts
 * supply { draftIdentity, metrics, view } as in text-pointer-selection.mjs.
 * The previous layout also supplies draft. If present, the new draft must
 * still have the same text. A newly shared offset uses the mapper's first
 * stop. Only a reflowed result has a range to apply.
 */
export function reflowSelection(previous, next) {
  const { draft, draftIdentity, metrics, view } = previous;
  if (!validIdentity(draftIdentity) || !validIdentity(next.draftIdentity)) {
    throw new TypeError("both layouts require a draft identity");
  }
  if (draftIdentity !== next.draftIdentity) {
    return { status: "discarded", reason: "DRAFT_MISMATCH" };
  }
  if (typeof draft?.text !== "string" || draft.text !== metrics?.text ||
      draft.text !== next.metrics?.text ||
      (next.draft !== undefined && draft.text !== next.draft?.text)) {
    return { status: "discarded", reason: "STALE_TEXT" };
  }

  const { selectionStart, selectionEnd, anchorLineIndex, focusLineIndex } = draft;
  const oldAnchor = caretToSegment(metrics, { offset: selectionStart, lineIndex: anchorLineIndex }, view);
  const oldFocus = caretToSegment(metrics, { offset: selectionEnd, lineIndex: focusLineIndex }, view);
  const anchor = project(oldAnchor, metrics.lines, next);
  const focus = project(oldFocus, metrics.lines, next);
  const missing = [];
  if (!anchor) missing.push("anchor");
  if (!focus) missing.push("focus");
  if (missing.length) return { status: "ambiguous", missing };

  return {
    status: "reflowed",
    range: {
      selectionStart,
      selectionEnd,
      anchorLineIndex: anchor.lineIndex,
      focusLineIndex: focus.lineIndex,
    },
    geometry: { anchor, focus },
  };
}
