/**
 * Fit the authorized participant presentation into a measured inline width.
 * Measurements are supplied by the caller so this model never reads the DOM.
 */
export function fitParticipantStrip(state, measurements = {}) {
  const participants = state?.readAuthorized === true && Array.isArray(state.participants)
    ? state.participants
    : [];
  const labels = state?.labelByIdentity instanceof Map ? state.labelByIdentity : new Map();
  const focusedIdentity = state?.readAuthorized === true ? state.focusedIdentity : null;
  const availableWidth = finiteNonNegative(measurements.availableWidth);

  if (participants.length === 0 && state?.readAuthorized !== true) {
    return result([], [], false, null, null, availableWidth);
  }
  if (participants.length === 0) {
    return result([], [], false, null, null, availableWidth);
  }

  const entryWidth = measurements.entryWidth;
  const gapWidth = finiteNonNegative(measurements.gapWidth);
  const overflowWidth = measurements.overflowWidth;
  const widths = participants.map((person, index) => readMeasurement(entryWidth, person, labels.get(person.identity), index));
  const fittingPrefixes = [];

  for (let visibleCount = 0; visibleCount <= participants.length; visibleCount += 1) {
    const hiddenCount = participants.length - visibleCount;
    const needsOverflow = hiddenCount > 0;
    const entryTotal = widths.slice(0, visibleCount).reduce((sum, width) => sum + (width ?? 0), 0);
    const gapCount = Math.max(0, visibleCount - 1) + (needsOverflow && visibleCount > 0 ? 1 : 0);
    const controlWidth = needsOverflow ? readOverflowMeasurement(overflowWidth, hiddenCount) : 0;
    const knownEntries = widths.slice(0, visibleCount).every(Number.isFinite);
    const hasMeasurements = availableWidth !== null && knownEntries && gapWidth !== null && controlWidth !== null;
    const totalWidth = hasMeasurements ? entryTotal + gapWidth * gapCount + controlWidth : Infinity;
    if (hasMeasurements && totalWidth <= availableWidth) fittingPrefixes.push(visibleCount);
  }

  if (fittingPrefixes.length === 0) {
    const all = participants.map((person) => participantRow(person, labels));
    return result([], all, true, focusedIdentity, "overflow", null);
  }

  const visibleCount = Math.max(...fittingPrefixes);
  const visible = participants.slice(0, visibleCount).map((person) => participantRow(person, labels));
  const hidden = participants.slice(visibleCount).map((person) => participantRow(person, labels));
  const hiddenFocused = focusedIdentity !== null && hidden.some((person) => person.identity === focusedIdentity);
  const visibleFocused = focusedIdentity !== null && visible.some((person) => person.identity === focusedIdentity);
  const focusTarget = hiddenFocused ? "overflow" : visibleFocused ? "participant" : null;
  return result(visible, hidden, false, hiddenFocused ? focusedIdentity : null, focusTarget, availableWidth);
}

function result(visible, hidden, compactFallback, focusReturnIdentity, focusTarget, availableWidth) {
  const hiddenCount = hidden.length;
  return {
    compactFallback,
    availableWidth,
    visibleParticipants: visible,
    overflowParticipants: hidden,
    overflowCount: hiddenCount,
    overflowAccessibleName: hiddenCount === 0
      ? null
      : `Show ${hiddenCount} ${hiddenCount === 1 ? "hidden participant" : "hidden participants"}`,
    focusTarget,
    focusReturnIdentity,
  };
}

function participantRow(person, labels) {
  const label = labels.get(person.identity) ?? person.displayName ?? "Participant";
  return { identity: person.identity, label, accessibleName: label };
}

function finiteNonNegative(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function readMeasurement(source, person, label, index) {
  let value;
  if (typeof source === "function") value = source(person.identity, label, index);
  else if (source instanceof Map) value = source.get(person.identity);
  else if (Array.isArray(source)) value = source[index];
  else if (source && typeof source === "object") value = source[person.identity];
  return finiteNonNegative(value);
}

function readOverflowMeasurement(source, hiddenCount) {
  let value;
  if (typeof source === "function") value = source(hiddenCount);
  else if (source instanceof Map) value = source.get(hiddenCount);
  else if (source && typeof source === "object") value = source[hiddenCount];
  return finiteNonNegative(value);
}
