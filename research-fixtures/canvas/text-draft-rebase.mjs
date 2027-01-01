import { replaceTextRange } from "./scene-text-range-edit.mjs";

function copyDraft(draft) {
  return draft !== null && typeof draft === "object" ? { ...draft } : draft;
}

function isSurrogateSplit(text, offset) {
  if (offset <= 0 || offset >= text.length) return false;
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

function review(draft, error) {
  return { ok: false, status: "needs-review", error, draft: copyDraft(draft) };
}

/**
 * Preview a local replacement after applying one explicitly supplied remote
 * replacement against the same baseline. This is a text-edit preview only;
 * it neither sends nor resolves concurrent writes.
 */
export function previewTextDraftRebase(request) {
  if (request === null || typeof request !== "object") {
    return review(undefined, "INVALID_DRAFT");
  }
  const {
    baseline,
    selectionStart,
    selectionEnd,
    remote,
    localReplacement,
    maxDraftLength,
  } = request;
  const original = { text: baseline, selectionStart, selectionEnd };
  if (typeof baseline !== "string" || typeof localReplacement !== "string") {
    return review(original, "INVALID_DRAFT");
  }
  if (!remote || typeof remote !== "object") return review(original, "INVALID_REMOTE");
  if (remote.baseText !== baseline) return review(original, "STALE_BASELINE");
  if (
    !Number.isInteger(remote.start) || !Number.isInteger(remote.end) ||
    typeof remote.replacement !== "string"
  ) {
    return review(original, "INVALID_REMOTE");
  }

  const { start: remoteStart, end: remoteEnd, replacement } = remote;
  if (!Number.isInteger(selectionStart) || !Number.isInteger(selectionEnd)) {
    return review(original, "INVALID_RANGE");
  }
  const low = Math.min(selectionStart, selectionEnd);
  const high = Math.max(selectionStart, selectionEnd);
  if (
    low < 0 || high > baseline.length || remoteStart < 0 || remoteEnd < remoteStart ||
    remoteEnd > baseline.length
  ) {
    return review(original, "INVALID_RANGE");
  }
  if (
    isSurrogateSplit(baseline, selectionStart) || isSurrogateSplit(baseline, selectionEnd) ||
    isSurrogateSplit(baseline, remoteStart) || isSurrogateSplit(baseline, remoteEnd)
  ) {
    return review(original, "SURROGATE_SPLIT");
  }

  const remoteIsInsertion = remoteStart === remoteEnd;
  const localIsInsertion = low === high;
  if (remoteIsInsertion && localIsInsertion && remoteStart === low) {
    return review(original, "AMBIGUOUS_SIMULTANEOUS_INSERTIONS");
  }

  let shiftSelection = false;
  if (remoteIsInsertion) {
    if (remoteStart > low && remoteStart < high) return review(original, "OVERLAPPING_RANGES");
    // At the local range's start the remote insertion is before it; at its end
    // the remote insertion is after it. For a caret, only a strictly earlier
    // insertion moves the caret (the equal-position case was refused above).
    shiftSelection = localIsInsertion ? remoteStart < low : remoteStart <= low;
  } else if (remoteEnd <= low) {
    shiftSelection = true;
  } else if (remoteStart >= high) {
    shiftSelection = false;
  } else {
    return review(original, "OVERLAPPING_RANGES");
  }

  const remoteDraft = {
    text: baseline.slice(0, remoteStart) + replacement + baseline.slice(remoteEnd),
    selectionStart: selectionStart + (shiftSelection ? replacement.length - (remoteEnd - remoteStart) : 0),
    selectionEnd: selectionEnd + (shiftSelection ? replacement.length - (remoteEnd - remoteStart) : 0),
  };
  const applied = replaceTextRange(remoteDraft, localReplacement, maxDraftLength);
  if (!applied.ok) return review(original, applied.error);
  return {
    ok: true,
    status: "preview",
    draft: applied.draft,
    remoteDraft,
    caret: applied.caret,
  };
}
