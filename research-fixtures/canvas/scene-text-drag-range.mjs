import { replaceTextRange } from "./scene-text-range-edit.mjs";

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

function unchanged(draft, error) {
  const copy = draft !== null && typeof draft === "object" ? { ...draft } : draft;
  return { ok: false, draft: copy, caret: null, error };
}

function validOffset(text, offset) {
  return Number.isInteger(offset) && offset >= 0 && offset <= text.length;
}

function boundaryError(text, offsets) {
  const segments = graphemes.segment(text);
  for (const offset of offsets) {
    if (offset === 0 || offset === text.length) continue;
    // In well-formed UTF-16 a low surrogate always follows its high surrogate.
    const unit = text.charCodeAt(offset);
    if (unit >= 0xdc00 && unit <= 0xdfff) return "SURROGATE_SPLIT";
    if (segments.containing(offset).index !== offset) return "GRAPHEME_SPLIT";
  }
  return null;
}

/**
 * Preview a "move" or "copy" of a nonempty selection. The destination is a
 * UTF-16 offset in the original draft. A move onto or between its endpoints
 * keeps the selection unchanged. A copy always selects the new occurrence.
 * selectionStart is the anchor and selectionEnd is the focus (caret).
 */
export function previewTextDragRange(draft, destination, mode, maxDraftLength) {
  if (draft === null || typeof draft !== "object" || typeof draft.text !== "string") {
    return unchanged(draft, "INVALID_DRAFT");
  }
  if (mode !== "move" && mode !== "copy") return unchanged(draft, "INVALID_MODE");
  if (!Number.isInteger(maxDraftLength) || maxDraftLength < 0) {
    return unchanged(draft, "INVALID_BUDGET");
  }

  const { text, selectionStart: anchor, selectionEnd: focus } = draft;
  if (!validOffset(text, anchor) || !validOffset(text, focus) || anchor === focus) {
    return unchanged(draft, "INVALID_RANGE");
  }
  if (!validOffset(text, destination)) return unchanged(draft, "INVALID_DESTINATION");

  const start = Math.min(anchor, focus);
  const end = Math.max(anchor, focus);
  const width = end - start;
  if (text.length + (mode === "copy" ? width : 0) > maxDraftLength) {
    return unchanged(draft, "DRAFT_TOO_LONG");
  }
  if (!text.isWellFormed()) return unchanged(draft, "INVALID_UTF16");
  const inputError = boundaryError(text, [start, end, destination]);
  if (inputError) return unchanged(draft, inputError);

  let base = draft;
  let at = destination;
  if (mode === "move") {
    if (destination >= start && destination <= end) {
      return { ok: true, draft: { ...draft }, caret: focus };
    }
    const removed = replaceTextRange(draft, "", maxDraftLength);
    if (!removed.ok) return removed;
    base = removed.draft;
    if (destination > end) at -= width;

    // Removal can change how later regional indicators pair into flags.
    const dropError = boundaryError(base.text, [at]);
    if (dropError) return unchanged(draft, dropError);
  }

  const inserted = replaceTextRange(
    { ...base, selectionStart: at, selectionEnd: at },
    text.slice(start, end),
    maxDraftLength,
  );
  if (!inserted.ok) return unchanged(draft, inserted.error);

  // Adjacent characters can join across the splice, for example into CRLF.
  const after = inserted.caret;
  const outputError = boundaryError(inserted.draft.text, [at, after]);
  if (outputError) return unchanged(draft, outputError);

  const selectionStart = anchor < focus ? at : after;
  const selectionEnd = anchor < focus ? after : at;
  return {
    ok: true,
    draft: { ...inserted.draft, selectionStart, selectionEnd },
    caret: selectionEnd,
  };
}
