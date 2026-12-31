const DIRECTIONS = new Set(["increase", "decrease"]);
const SOURCES = new Set(["keyboard", "pointer"]);

function validInteger(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function readRawPosition(rawText, min, max) {
  if (typeof rawText !== "string" || !/^-?\d+$/.test(rawText.trim())) return null;
  const value = Number(rawText.trim());
  return validInteger(value, min, max) ? value : null;
}

function unavailable(reason, source, direction) {
  const reasons = {
    "write-access-unavailable": "Position cannot be changed because write access is unavailable.",
    "invalid-field-text": "Enter a whole-number position from 0 to 100 before stepping.",
    "minimum-reached": "Position is already at the minimum of 0.",
    "maximum-reached": "Position is already at the maximum of 100.",
    "press-active": "Finish or cancel the current pointer press first.",
    "press-mismatch": "This pointer press is no longer active.",
    "permission-changed": "Write access changed before the step could be confirmed.",
    "stale-preview": "The position changed after this preview was created.",
    "invalid-request": "Choose one increase or decrease step from the keyboard or pointer.",
  };
  return {
    status: "unavailable",
    reason,
    message: reasons[reason] ?? "This position step is unavailable.",
    ...(SOURCES.has(source) ? { source } : {}),
    ...(DIRECTIONS.has(direction) ? { direction } : {}),
  };
}

/**
 * Create an experimental whole-number position editor based on the T7 shell's
 * inclusive 0–100 range. `rawText` is preserved independently from the most
 * recent valid integer draft. A step only becomes a draft on confirmation.
 */
export function createPositionAdjustment({
  rawText = "0",
  lastValidDraft = 0,
  writable = true,
} = {}) {
  const min = 0;
  const max = 100;
  if (!validInteger(lastValidDraft, min, max) || typeof rawText !== "string" || typeof writable !== "boolean") {
    throw new TypeError("Expected raw text, a whole-number draft from 0 to 100, and a writable boolean.");
  }
  return {
    rawText,
    lastValidDraft,
    min,
    max,
    writable,
    revision: 0,
    activePress: null,
  };
}

/** Keep the user's exact text while updating the draft only for valid values. */
export function typePositionText(state, rawText) {
  if (!state || typeof rawText !== "string") throw new TypeError("Position text must be a string.");
  const parsed = readRawPosition(rawText, state.min, state.max);
  return {
    ...state,
    rawText,
    lastValidDraft: parsed === null ? state.lastValidDraft : parsed,
    revision: state.revision + 1,
    activePress: null,
  };
}

/** Model a current permission snapshot and invalidate any held pointer press. */
export function setPositionWriteAccess(state, writable) {
  if (!state || typeof writable !== "boolean") throw new TypeError("Write access must be a boolean.");
  return {
    ...state,
    writable,
    revision: state.revision + 1,
    activePress: null,
  };
}

/** Return a labelled proposal without changing raw text or the draft. */
export function previewPositionStep(state, { direction, source } = {}) {
  if (!state || !DIRECTIONS.has(direction) || !SOURCES.has(source)) {
    return unavailable("invalid-request", source, direction);
  }
  if (!state.writable) return unavailable("write-access-unavailable", source, direction);
  if (state.activePress) return unavailable("press-active", source, direction);

  const current = readRawPosition(state.rawText, state.min, state.max);
  if (current === null || current !== state.lastValidDraft) {
    return unavailable("invalid-field-text", source, direction);
  }
  const proposed = current + (direction === "increase" ? 1 : -1);
  if (proposed < state.min) return unavailable("minimum-reached", source, direction);
  if (proposed > state.max) return unavailable("maximum-reached", source, direction);

  return {
    status: "preview",
    label: `${direction === "increase" ? "Increase" : "Decrease"} position`,
    source,
    direction,
    from: current,
    to: proposed,
    valueText: `${current} to ${proposed}`,
    focusTarget: "position-field",
    baseRevision: state.revision,
  };
}

/** Begin one pointer press. It records a proposal but does not edit the draft. */
export function beginPositionPress(state, { direction, pointerId } = {}) {
  if (!state || !Number.isInteger(pointerId)) return { state, result: unavailable("invalid-request", "pointer", direction) };
  if (state.activePress) return { state, result: unavailable("press-active", "pointer", direction) };
  const preview = previewPositionStep(state, { direction, source: "pointer" });
  if (preview.status !== "preview") return { state, result: preview };
  const nextState = { ...state, activePress: { pointerId, preview } };
  return { state: nextState, result: preview };
}

/** Cancel a held press without changing the field or its last valid draft. */
export function cancelPositionPress(state, pointerId) {
  if (!state?.activePress || state.activePress.pointerId !== pointerId) {
    return { state, result: unavailable("press-mismatch", "pointer") };
  }
  return {
    state: { ...state, activePress: null },
    result: { status: "cancelled", source: "pointer", pointerId, focusTarget: "position-field" },
  };
}

/** Confirm the exact current proposal as a local draft after rechecking access. */
export function confirmPositionStep(state, preview, { pointerId } = {}) {
  if (!state || preview?.status !== "preview") return { state, result: unavailable("invalid-request") };
  if (!state.writable) return { state: { ...state, activePress: null }, result: unavailable("permission-changed", preview.source, preview.direction) };
  const currentPreview = previewPositionStep(
    preview.source === "pointer" ? { ...state, activePress: null } : state,
    { direction: preview.direction, source: preview.source },
  );
  const matchesCurrentProposal = currentPreview.status === "preview" &&
    preview.baseRevision === currentPreview.baseRevision && preview.from === currentPreview.from &&
    preview.to === currentPreview.to && preview.label === currentPreview.label &&
    preview.valueText === currentPreview.valueText && preview.focusTarget === currentPreview.focusTarget;
  if (!matchesCurrentProposal) {
    return { state: { ...state, activePress: null }, result: unavailable("stale-preview", preview.source, preview.direction) };
  }
  if (preview.source === "pointer" &&
    (state.activePress?.pointerId !== pointerId || state.activePress.preview !== preview)) {
    return { state: { ...state, activePress: null }, result: unavailable("press-mismatch", "pointer", preview.direction) };
  }
  if (preview.source !== "keyboard" && preview.source !== "pointer") {
    return { state, result: unavailable("invalid-request") };
  }
  const next = {
    ...state,
    rawText: String(preview.to),
    lastValidDraft: preview.to,
    revision: state.revision + 1,
    activePress: null,
  };
  return {
    state: next,
    result: {
      status: "drafted",
      label: `${preview.label}: ${preview.to}`,
      source: preview.source,
      value: preview.to,
      focusTarget: "position-field",
      committed: false,
    },
  };
}
