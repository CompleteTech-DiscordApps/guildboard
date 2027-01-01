import { replaceTextRange } from "./scene-text-range-edit.mjs";

/**
 * Build bounded, local undo history for immutable text draft replacements.
 * A history belongs to the exact draft objects it produced; replacing a draft
 * elsewhere makes its previous inverse unavailable.
 */
export function createTextSpliceHistory({ maxEntries, maxRetainedText } = {}) {
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 0) {
    throw new TypeError("maxEntries must be a non-negative safe integer");
  }
  if (!Number.isSafeInteger(maxRetainedText) || maxRetainedText < 0) {
    throw new TypeError("maxRetainedText must be a non-negative safe integer");
  }

  const tokens = new WeakMap();
  let entries = [];
  let retainedText = 0;
  let incomplete = false;

  function mark(draft) {
    tokens.set(draft, Symbol("draft-state"));
    return tokens.get(draft);
  }

  function replace(draft, replacement) {
    if (!draft || typeof draft !== "object" || typeof draft.text !== "string") {
      return replaceTextRange(draft, replacement, Number.MAX_SAFE_INTEGER);
    }
    const { selectionStart: start, selectionEnd: end, text } = draft;
    const result = replaceTextRange(draft, replacement, Number.MAX_SAFE_INTEGER);
    if (!result.ok) return result;

    const rangeStart = Math.min(start, end);
    const rangeEnd = Math.max(start, end);
    const removed = text.slice(rangeStart, rangeEnd);
    const inserted = replacement;

    // A new edit after undo starts a new branch and drops all forward steps.
    const cost = removed.length + inserted.length;
    if (cost > maxRetainedText || maxEntries === 0) {
      entries = [];
      retainedText = 0;
      incomplete = true;
      mark(result.draft);
      return result;
    }

    const entry = {
      start: rangeStart,
      removed,
      inserted,
      selectionStart: start,
      selectionEnd: end,
      expectedToken: mark(result.draft),
      cost,
    };
    entries.push(entry);
    while (entries.length > maxEntries || retainedText + cost > maxRetainedText) {
      const evicted = entries.shift();
      if (evicted) retainedText -= evicted.cost;
      incomplete = true;
    }
    retainedText += cost;
    return result;
  }

  function undo(draft) {
    if (entries.length === 0) return { ok: false, draft, error: "NO_HISTORY" };
    const entry = entries[entries.length - 1];
    if (!draft || typeof draft !== "object" || tokens.get(draft) !== entry.expectedToken) {
      return { ok: false, draft, error: "DRAFT_MISMATCH" };
    }

    const end = entry.start + entry.inserted.length;
    const inverseInput = {
      ...draft,
      selectionStart: entry.start,
      selectionEnd: end,
    };
    const result = replaceTextRange(inverseInput, entry.removed, Number.MAX_SAFE_INTEGER);
    if (!result.ok) return result;
    result.draft.selectionStart = entry.selectionStart;
    result.draft.selectionEnd = entry.selectionEnd;

    entries.pop();
    retainedText -= entry.cost;
    const restoredToken = mark(result.draft);
    if (entries.length > 0) entries[entries.length - 1].expectedToken = restoredToken;
    return result;
  }

  return {
    replace,
    undo,
    get incomplete() {
      return incomplete;
    },
  };
}
