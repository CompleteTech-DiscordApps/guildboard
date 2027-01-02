import { replaceTextRange } from "./scene-text-range-edit.mjs";

export const DEFAULT_MAX_STYLE_RUNS = 256;

function unchanged(draft, error) {
  const copy = draft !== null && typeof draft === "object" ? { ...draft } : draft;
  return { ok: false, draft: copy, caret: null, error };
}

function isJsonValue(value, seen = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || seen.has(value)) return false;
  seen.add(value);
  let valid;
  if (Array.isArray(value)) {
    const keys = Reflect.ownKeys(value);
    valid = keys.length === value.length + 1 &&
      keys.includes("length") &&
      Array.from({ length: value.length }, (_, index) => String(index))
        .every(key => keys.includes(key)) &&
      value.every(item => isJsonValue(item, seen));
  } else {
    const prototype = Object.getPrototypeOf(value);
    valid = (prototype === Object.prototype || prototype === null) &&
      Object.keys(value).every(key => isJsonValue(value[key], seen));
  }
  seen.delete(value);
  return valid;
}

function cloneStyle(style) {
  if (Array.isArray(style)) return style.map(cloneStyle);
  if (style !== null && typeof style === "object") {
    return Object.fromEntries(Object.keys(style).map(key => [key, cloneStyle(style[key])]));
  }
  return style;
}

function stylesEqual(left, right) {
  if (Object.is(left, right)) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => stylesEqual(value, right[index]));
  }
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length && leftKeys.every((key, index) =>
    key === rightKeys[index] && stylesEqual(left[key], right[key]));
}

function completeRuns(text, runs) {
  if (!Array.isArray(runs)) return false;
  if (text.length === 0) return runs.length === 0;
  if (runs.length === 0) return false;

  let offset = 0;
  for (const run of runs) {
    if (run === null || typeof run !== "object" || Array.isArray(run)) return false;
    if (!Number.isInteger(run.start) || !Number.isInteger(run.end) ||
        run.start !== offset || run.end <= run.start || run.end > text.length ||
        isSurrogatePairBoundary(text, run.start) || isSurrogatePairBoundary(text, run.end) ||
        !Object.hasOwn(run, "style") || !isJsonValue(run.style)) return false;
    offset = run.end;
  }
  return offset === text.length;
}

function isSurrogatePairBoundary(text, offset) {
  if (offset <= 0 || offset >= text.length) return false;
  const previous = text.charCodeAt(offset - 1);
  const next = text.charCodeAt(offset);
  return previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
}

function appendRun(runs, start, end, style) {
  if (start >= end) return;
  const previous = runs.at(-1);
  if (previous && previous.end === start && stylesEqual(previous.style, style)) {
    previous.end = end;
  } else {
    runs.push({ start, end, style: cloneStyle(style) });
  }
}

/**
 * Replace the selected text range while carrying its UTF-16 style spans.
 * A run sequence must cover the complete source text. Failures retain an
 * unchanged draft preview and never mutate source runs or nested style data.
 */
export function replaceTextRangeWithStyleRuns(
  draft,
  replacement,
  typingStyle,
  maxDraftLength,
  maxStyleRuns = DEFAULT_MAX_STYLE_RUNS,
) {
  if (draft === null || typeof draft !== "object" || typeof draft.text !== "string") {
    return unchanged(draft, "INVALID_DRAFT");
  }
  if (!completeRuns(draft.text, draft.styleRuns)) return unchanged(draft, "INVALID_STYLE_RUNS");
  if (!isJsonValue(typingStyle)) return unchanged(draft, "INVALID_TYPING_STYLE");
  if (!Number.isInteger(maxStyleRuns) || maxStyleRuns < 0) {
    return unchanged(draft, "INVALID_STYLE_RUN_LIMIT");
  }
  if (Array.isArray(draft.styleRuns) && draft.styleRuns.length > maxStyleRuns) {
    return unchanged(draft, "STYLE_RUNS_TOO_FRAGMENTED");
  }

  const splice = replaceTextRange(draft, replacement, maxDraftLength);
  if (!splice.ok) return splice;

  const start = Math.min(draft.selectionStart, draft.selectionEnd);
  const end = Math.max(draft.selectionStart, draft.selectionEnd);
  const replacementEnd = start + replacement.length;
  const delta = replacement.length - (end - start);
  const runs = [];

  for (const run of draft.styleRuns) {
    const prefixEnd = Math.min(run.end, start);
    if (run.start < prefixEnd) appendRun(runs, run.start, prefixEnd, run.style);
  }
  if (replacement.length > 0) appendRun(runs, start, replacementEnd, typingStyle);
  for (const run of draft.styleRuns) {
    const suffixStart = Math.max(run.start, end);
    if (suffixStart < run.end) {
      appendRun(runs, suffixStart + delta, run.end + delta, run.style);
    }
  }

  if (!completeRuns(splice.draft.text, runs) || isSurrogatePairBoundary(splice.draft.text, splice.caret)) {
    return unchanged(draft, "SURROGATE_SPLIT");
  }
  if (runs.length > maxStyleRuns) return unchanged(draft, "STYLE_RUNS_TOO_FRAGMENTED");
  return {
    ...splice,
    draft: { ...splice.draft, styleRuns: runs },
  };
}
