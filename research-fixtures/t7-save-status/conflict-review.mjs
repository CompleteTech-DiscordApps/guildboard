/** Synthetic T7 model for recovering from a confirmed edit conflict. */
const copy = (value) => structuredClone(value);

export function createConflictReview({ accepted, lineageId, revision, draft, access = "editor" }) {
  let state = { access, accepted: copy(accepted), lineageId, revision: String(revision), draft: copy(draft), phase: "draft", dialogOpen: false, generation: 0, focusTarget: null, outcome: null };
  const view = () => copy(state);
  const invalidate = () => { state.generation += 1; };

  function confirmedConflict() {
    if (state.access !== "editor") return false;
    invalidate(); state.phase = "conflict-review"; state.dialogOpen = true;
    state.outcome = "confirmed-conflict"; state.focusTarget = "conflict-review-heading";
    return true;
  }
  function unknownOutcome() {
    if (state.access === "unavailable") return false;
    invalidate(); state.phase = "unknown"; state.dialogOpen = false;
    state.outcome = "unresolved"; state.focusTarget = "save-status";
    return true;
  }
  function confirmationToken() { return state.dialogOpen && state.phase === "conflict-review" ? state.generation : null; }
  function updateAccepted({ accepted, lineageId, revision }) {
    if (state.access === "unavailable") return false;
    if (lineageId !== state.lineageId) return changeLineage({ lineageId, accepted, revision });
    state.accepted = copy(accepted); state.revision = String(revision);
    if (state.dialogOpen) invalidate();
    return true;
  }
  function discardDraft(token) {
    if (token !== state.generation || !state.dialogOpen || state.phase !== "conflict-review" || state.access !== "editor") return false;
    state.draft = null; state.phase = "ready"; state.dialogOpen = false;
    state.outcome = "discarded"; state.focusTarget = "conflict-review-trigger"; invalidate();
    return true;
  }
  function returnToEditing(token) {
    if (token !== state.generation || !state.dialogOpen || state.phase !== "conflict-review" || state.access !== "editor") return false;
    state.phase = "draft"; state.dialogOpen = false; state.outcome = null;
    state.focusTarget = "draft-editor"; invalidate();
    return true;
  }
  function cancel() {
    if (!state.dialogOpen || state.phase !== "conflict-review") return false;
    state.phase = "draft"; state.dialogOpen = false; state.outcome = null;
    state.focusTarget = "conflict-review-trigger"; invalidate();
    return true;
  }
  function keydown(event) {
    if (event?.key === "Escape") { event.preventDefault?.(); return cancel(); }
    // Enter and Space never confirm or submit; native buttons own activation.
    return false;
  }
  function changeLineage({ lineageId, accepted, revision }) {
    invalidate(); state.lineageId = lineageId; state.accepted = copy(accepted); state.revision = String(revision);
    state.phase = "lineage-changed"; state.dialogOpen = false; state.outcome = "unresolved";
    state.focusTarget = "save-status";
    return true;
  }
  function withdrawRead() {
    invalidate(); state.access = "unavailable"; state.accepted = null; state.draft = null;
    state.lineageId = null; state.revision = null; state.phase = "unavailable";
    state.dialogOpen = false; state.outcome = "unresolved"; state.focusTarget = "save-status";
  }
  return Object.freeze({ view, confirmedConflict, unknownOutcome, confirmationToken, updateAccepted, discardDraft, returnToEditing, cancel, keydown, changeLineage, withdrawRead });
}

/** Semantic content for the fixture; accepted and draft values stay distinct. */
export function conflictReviewMarkup(state) {
  if (!state.dialogOpen || state.phase !== "conflict-review") return "";
  const escape = (value) => String(value).replace(/[&<>\"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character]);
  return `<section role="dialog" aria-modal="true" aria-labelledby="conflict-review-heading"><h2 id="conflict-review-heading" tabindex="-1">Edit conflict</h2><p role="status">The edit was not accepted. Review the retained draft and the current accepted value.</p><section aria-labelledby="retained-draft-label"><h3 id="retained-draft-label">Retained draft</h3><pre>${escape(JSON.stringify(state.draft))}</pre></section><section aria-labelledby="accepted-value-label"><h3 id="accepted-value-label">Current accepted value</h3><p>Revision ${escape(state.revision)}</p><pre>${escape(JSON.stringify(state.accepted))}</pre></section><button type="button" data-action="return">Return to editing</button><button type="button" data-action="discard">Discard draft</button><button type="button" data-action="cancel">Cancel</button></section>`;
}
