import { replaceTextRange } from "./scene-text-range-edit.mjs";

/**
 * Paste plain text into a draft after normalizing source hard breaks to LF.
 * Stored draft text is left untouched outside the selected range.
 *
 * Source boundary offsets use UTF-16 code units. For CRLF, the source boundary
 * between CR and LF maps to the boundary before the single normalized LF
 * (left affinity). A source boundary splitting a surrogate pair maps to null.
 *
 * On success, sourceBoundaryToDraftOffset maps every safe source boundary to
 * its offset in the resulting draft, including the splice's starting offset.
 * Failure results retain replaceTextRange's detached unchanged draft preview.
 */
export function pastePlainTextIntoDraft(draft, sourceText, maxDraftLength) {
  if (typeof sourceText !== "string") {
    const preview = draft !== null && typeof draft === "object" ? { ...draft } : draft;
    return { ok: false, draft: preview, caret: null, error: "INVALID_SOURCE" };
  }

  const normalized = normalizeHardBreaks(sourceText);
  const splice = replaceTextRange(draft, normalized.text, maxDraftLength);
  if (!splice.ok) return splice;

  const insertionStart = Math.min(draft.selectionStart, draft.selectionEnd);
  return {
    ...splice,
    normalizedReplacement: normalized.text,
    sourceBoundaryToDraftOffset: normalized.boundaries.map(offset =>
      offset === null ? null : insertionStart + offset,
    ),
  };
}

function normalizeHardBreaks(sourceText) {
  const boundaries = new Array(sourceText.length + 1);
  let normalized = "";
  let sourceOffset = 0;
  boundaries[0] = 0;

  while (sourceOffset < sourceText.length) {
    const code = sourceText.charCodeAt(sourceOffset);
    if (code === 0x000d) {
      normalized += "\n";
      if (sourceText.charCodeAt(sourceOffset + 1) === 0x000a) {
        // CRLF becomes one LF. The interior boundary has left affinity.
        boundaries[sourceOffset + 1] = normalized.length - 1;
        sourceOffset += 2;
      } else {
        sourceOffset += 1;
      }
      boundaries[sourceOffset] = normalized.length;
      continue;
    }

    if (code >= 0xd800 && code <= 0xdbff && sourceOffset + 1 < sourceText.length) {
      const next = sourceText.charCodeAt(sourceOffset + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        normalized += sourceText.slice(sourceOffset, sourceOffset + 2);
        boundaries[sourceOffset + 1] = null;
        sourceOffset += 2;
        boundaries[sourceOffset] = normalized.length;
        continue;
      }
    }

    normalized += sourceText[sourceOffset];
    sourceOffset += 1;
    boundaries[sourceOffset] = normalized.length;
  }

  return { text: normalized, boundaries };
}
