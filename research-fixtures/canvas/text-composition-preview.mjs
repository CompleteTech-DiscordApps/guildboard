import { replaceTextRange } from "./scene-text-range-edit.mjs";

function copyDraft(draft) {
  return draft !== null && typeof draft === "object" ? { ...draft } : draft;
}

function sameDraft(left, right) {
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
    return Object.is(left, right);
  }
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return leftKeys.length === rightKeys.length && leftKeys.every((key) =>
    Object.hasOwn(right, key) && Object.is(left[key], right[key]));
}

function result(session, draft, fields = {}) {
  return { ok: true, status: session.status, session, draft, ...fields };
}

function ignored(session, draft, fields = {}) {
  return result(session, draft, { ignored: true, ...fields });
}

/**
 * Start a composition transaction over the draft's current selection.
 * `draftIdentity` is a caller supplied token that changes when the editing
 * target or its revision changes. Observations never infer browser event order.
 */
export function beginTextComposition(draft, draftIdentity) {
  if (
    draft === null || typeof draft !== "object" || typeof draft.text !== "string" ||
    draftIdentity === undefined || draftIdentity === null
  ) {
    return { ok: false, error: "INVALID_DRAFT" };
  }

  const baseDraft = Object.freeze(copyDraft(draft));
  const session = Object.freeze({
    status: "active",
    baseDraft,
    baseIdentity: draftIdentity,
    previewDraft: baseDraft,
  });
  return { ok: true, session };
}

/**
 * Apply one supplied composition observation. Updates always derive from the
 * immutable base range. A failed update leaves the prior preview available;
 * cancellation restores the base selection; stale focus or draft observations
 * discard the session and leave the caller's current draft untouched.
 */
export function observeTextComposition(session, observation, currentDraft, maxDraftLength) {
  if (!session || !["active", "committed", "cancelled", "discarded"].includes(session.status)) {
    return { ok: false, error: "INVALID_SESSION", draft: copyDraft(currentDraft) };
  }
  if (session.status !== "active") return ignored(session, currentDraft);
  if (
    !observation || typeof observation !== "object" ||
    !["update", "end", "cancel"].includes(observation.type) ||
    typeof observation.focused !== "boolean" ||
    !Object.hasOwn(observation, "draftIdentity") ||
    ((observation.type === "update" || observation.type === "end") && typeof observation.text !== "string")
  ) {
    return result(session, copyDraft(session.previewDraft), {
      ok: false,
      error: "INVALID_OBSERVATION",
    });
  }

  if (
    !observation.focused ||
    !Object.is(observation.draftIdentity, session.baseIdentity) ||
    !sameDraft(currentDraft, session.baseDraft)
  ) {
    const discarded = Object.freeze({ ...session, status: "discarded" });
    return ignored(discarded, currentDraft);
  }

  if (observation.type === "cancel") {
    const cancelled = Object.freeze({ ...session, status: "cancelled" });
    return result(cancelled, copyDraft(session.baseDraft));
  }

  const replacement = replaceTextRange(session.baseDraft, observation.text, maxDraftLength);
  if (!replacement.ok) {
    return result(session, copyDraft(session.previewDraft), {
      ok: false,
      error: replacement.error,
    });
  }

  if (observation.type === "update") {
    const updated = Object.freeze({ ...session, previewDraft: Object.freeze(replacement.draft) });
    return result(updated, copyDraft(updated.previewDraft));
  }

  const committed = Object.freeze({ ...session, status: "committed" });
  return result(committed, replacement.draft);
}
