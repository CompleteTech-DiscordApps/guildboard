import { replaceTextRange } from "./scene-text-range-edit.mjs";

/**
 * Delete the selected range, or one adjacent extended grapheme cluster when
 * the selection is collapsed. Offsets and the returned caret use UTF-16 units.
 *
 * Segmentation uses the host runtime's built-in Intl.Segmenter Unicode data;
 * supported Node/browser runtimes must provide grapheme segmentation. Text is
 * passed through unchanged and is never normalized.
 */
export function deleteDraftContent(draft, direction, maxDraftLength) {
  if (draft === null || typeof draft !== "object" || typeof draft.text !== "string") {
    const copy = draft !== null && typeof draft === "object" ? { ...draft } : draft;
    return { ok: false, draft: copy, caret: null, error: "INVALID_DRAFT" };
  }
  if (direction !== "backward" && direction !== "forward") {
    return unchanged(draft, "INVALID_DIRECTION");
  }

  const { text, selectionStart: start, selectionEnd: end } = draft;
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

  const boundaries = graphemeBoundaries(text);
  const low = Math.min(start, end);
  const high = Math.max(start, end);
  if (!boundaries.has(low) || !boundaries.has(high)) {
    return unchanged(draft, "AMBIGUOUS_GRAPHEME_RANGE");
  }

  let selectionStart = start;
  let selectionEnd = end;
  if (start === end) {
    if (direction === "backward") {
      selectionStart = previousBoundary(boundaries, start);
    } else {
      selectionEnd = nextBoundary(boundaries, end);
    }
  }

  const result = replaceTextRange(
    { ...draft, selectionStart, selectionEnd },
    "",
    maxDraftLength,
  );
  return result.ok ? result : unchanged(draft, result.error);
}

function unchanged(draft, error) {
  return { ok: false, draft: { ...draft }, caret: null, error };
}

function graphemeBoundaries(text) {
  // Intl.Segmenter indices and String.length both use UTF-16 offsets.
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const boundaries = new Set([0, text.length]);
  for (const { index, segment } of segmenter.segment(text)) {
    boundaries.add(index);
    boundaries.add(index + segment.length);
  }
  return boundaries;
}

function previousBoundary(boundaries, offset) {
  let previous = -Infinity;
  for (const boundary of boundaries) {
    if (boundary < offset && boundary > previous) previous = boundary;
  }
  return Number.isFinite(previous) ? previous : offset;
}

function nextBoundary(boundaries, offset) {
  let next = Infinity;
  for (const boundary of boundaries) {
    if (boundary > offset && boundary < next) next = boundary;
  }
  return Number.isFinite(next) ? next : offset;
}
