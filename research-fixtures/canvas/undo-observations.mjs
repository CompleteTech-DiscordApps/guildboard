// Summarize synthetic observations without treating editor UI state as accepted history.
const activations = new Set(['Enter', 'Space', 'Control+z', 'Meta+z']);
const focusMethods = new Set(['programmatic', 'Tab', 'Shift+Tab', 'shortcut']);

function requireIds(value, name) {
  if (!Array.isArray(value) || value.some(id => typeof id !== 'string' || id.length === 0)) {
    throw new TypeError(`${name} must be an array of non-empty IDs`);
  }
  if (new Set(value).size !== value.length) throw new TypeError(`${name} must contain unique IDs`);
}

function outcome(observation) {
  const {preparedIds, baselineIds, beforeIds, afterIds} = observation;
  const preparedPresentBefore = preparedIds.every(id => beforeIds.includes(id));
  const baselinePresentBefore = baselineIds.every(id => beforeIds.includes(id));
  const preparedRemoved = preparedIds.filter(id => !afterIds.includes(id));
  const preparedRemaining = preparedIds.filter(id => afterIds.includes(id));
  const baselineRemoved = baselineIds.filter(id => !afterIds.includes(id));
  const unrelatedRemoved = beforeIds.filter(id => !preparedIds.includes(id) && !afterIds.includes(id));
  const focusKnown = observation.focusComplete && typeof observation.focusAfter === 'string' && observation.focusAfter.length > 0;
  return {
    method: observation.method,
    activation: observation.activation,
    preparedChangeRemoved: observation.preparationComplete && preparedPresentBefore
      ? preparedRemoved.length === preparedIds.length : null,
    preparedIdsRemoved: observation.preparationComplete && preparedPresentBefore ? preparedRemoved : null,
    preparedIdsRemaining: observation.preparationComplete && preparedPresentBefore ? preparedRemaining : null,
    baselinePreserved: baselinePresentBefore ? baselineRemoved.length === 0 : null,
    unrelatedRemoved,
    focusChanged: focusKnown && typeof observation.focusBefore === 'string'
      ? observation.focusBefore !== observation.focusAfter : null,
    focusEndedAt: focusKnown ? observation.focusAfter : null,
    preparationComplete: observation.preparationComplete,
    focusComplete: observation.focusComplete,
  };
}

/** Return independent per-trial facts and flag duplicate identities that disagree. */
export function summarizeUndoObservations(observations) {
  if (!Array.isArray(observations)) throw new TypeError('observations must be an array');
  const rows = observations.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new TypeError(`observation ${index} must be an object`);
    const {method, activation, preparationComplete, focusComplete, focusBefore, focusAfter,
      preparedIds, baselineIds, beforeIds, afterIds} = entry;
    if (!focusMethods.has(method)) throw new TypeError(`observation ${index} has an unsupported method`);
    if (!activations.has(activation)) throw new TypeError(`observation ${index} has an unsupported activation`);
    if (typeof preparationComplete !== 'boolean' || typeof focusComplete !== 'boolean') {
      throw new TypeError(`observation ${index} must state preparation and focus completeness`);
    }
    for (const [name, ids] of Object.entries({preparedIds, baselineIds, beforeIds, afterIds})) requireIds(ids, name);
    if (focusBefore !== null && typeof focusBefore !== 'string') throw new TypeError('focusBefore must be a string or null');
    if (focusAfter !== null && typeof focusAfter !== 'string') throw new TypeError('focusAfter must be a string or null');
    const key = `${method}:${activation}`;
    return {key, ...outcome(entry)};
  });

  const grouped = new Map();
  for (const row of rows) {
    const group = grouped.get(row.key) ?? [];
    group.push(row);
    grouped.set(row.key, group);
  }
  const duplicates = [...grouped].filter(([, group]) => group.length > 1).map(([key, group]) => {
    const signatures = new Set(group.map(row => JSON.stringify({
      preparedChangeRemoved: row.preparedChangeRemoved,
      preparedIdsRemoved: row.preparedIdsRemoved,
      preparedIdsRemaining: row.preparedIdsRemaining,
      baselinePreserved: row.baselinePreserved,
      unrelatedRemoved: row.unrelatedRemoved,
      focusChanged: row.focusChanged,
      focusEndedAt: row.focusEndedAt,
    })));
    return {key, count: group.length, inconsistent: signatures.size > 1};
  });
  return {observations: rows, duplicates};
}
