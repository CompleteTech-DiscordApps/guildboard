import { replaceTextRange } from "./scene-text-range-edit.mjs";

const DEFAULT_TRACE_LIMIT = 256;
const HARD_TRACE_LIMIT = 4096;
const DEFAULT_STATE_LIMIT = 4096;
const HARD_STATE_LIMIT = 65536;
const DEFAULT_DRAFT_LIMIT = 4096;
const HARD_DRAFT_LIMIT = 100_000;

function failure(error, details = {}) {
  return { ok: false, error, ...details };
}

function validDraft(draft) {
  return draft !== null && typeof draft === "object" && !Array.isArray(draft) &&
    typeof draft.text === "string" && Number.isInteger(draft.selectionStart) &&
    Number.isInteger(draft.selectionEnd) && draft.selectionStart >= 0 &&
    draft.selectionEnd >= 0 && draft.selectionStart <= draft.text.length &&
    draft.selectionEnd <= draft.text.length;
}

function sameObservedDraft(expected, observed) {
  return validDraft(observed) && expected.text === observed.text &&
    expected.selectionStart === observed.selectionStart &&
    expected.selectionEnd === observed.selectionEnd;
}

/**
 * Replay bounded native text replacements and match callback snapshots to
 * monotone legal prefixes. Duplicate callbacks and skipped intermediate
 * prefixes are allowed; all still-plausible prefixes are retained.
 */
export function replayTextCallbackSequence({
  initialDraft,
  replacements,
  snapshots,
  finalDraft,
  maxTraceLength = DEFAULT_TRACE_LIMIT,
  maxStates = DEFAULT_STATE_LIMIT,
  maxDraftLength = DEFAULT_DRAFT_LIMIT,
} = {}) {
  if (!validDraft(initialDraft)) return failure("INVALID_INITIAL_DRAFT");
  if (!Array.isArray(replacements) || !Array.isArray(snapshots)) return failure("INVALID_TRACE");
  if (!Number.isInteger(maxTraceLength) || maxTraceLength < 1 || maxTraceLength > HARD_TRACE_LIMIT ||
      !Number.isInteger(maxStates) || maxStates < 1 || maxStates > HARD_STATE_LIMIT ||
      !Number.isInteger(maxDraftLength) || maxDraftLength < 0 || maxDraftLength > HARD_DRAFT_LIMIT) {
    return failure("INVALID_LIMIT");
  }
  if (replacements.length + snapshots.length > maxTraceLength) return failure("TRACE_TOO_LONG");
  if (initialDraft.text.length > maxDraftLength) return failure("DRAFT_TOO_LONG");

  const prefixStates = [{ ...initialDraft }];
  for (let index = 0; index < replacements.length; index++) {
    const operation = replacements[index];
    if (operation === null || typeof operation !== "object" || Array.isArray(operation) ||
        !Number.isInteger(operation.selectionStart) || !Number.isInteger(operation.selectionEnd) ||
        typeof operation.replacement !== "string") {
      return failure("INVALID_REPLACEMENT", { prefixIndex: index + 1 });
    }
    const source = {
      ...prefixStates[index],
      selectionStart: operation.selectionStart,
      selectionEnd: operation.selectionEnd,
    };
    const result = replaceTextRange(source, operation.replacement, maxDraftLength);
    if (!result.ok) return failure("REPLACEMENT_REJECTED", { prefixIndex: index + 1, cause: result.error });
    prefixStates.push(result.draft);
  }

  let plausiblePrefixes = [0];
  const matches = [];
  for (let callbackIndex = 0; callbackIndex < snapshots.length; callbackIndex++) {
    const next = new Set();
    for (const previousPrefix of plausiblePrefixes) {
      for (let prefix = previousPrefix; prefix < prefixStates.length; prefix++) {
        if (sameObservedDraft(prefixStates[prefix], snapshots[callbackIndex])) next.add(prefix);
      }
    }
    if (next.size === 0) return failure("UNMATCHED_CALLBACK", { callbackIndex, matches });
    if (next.size > maxStates) return failure("STATE_LIMIT", { callbackIndex, stateCount: next.size });
    plausiblePrefixes = [...next].sort((left, right) => left - right);
    matches.push({ callbackIndex, prefixes: [...plausiblePrefixes] });
  }

  if (finalDraft !== undefined && !sameObservedDraft(prefixStates.at(-1), finalDraft)) {
    return failure("UNMATCHED_FINAL_DRAFT", { matches, expectedFinal: prefixStates.at(-1) });
  }

  return {
    ok: true,
    matches,
    finalPrefixes: [prefixStates.length - 1],
    prefixStates,
  };
}
