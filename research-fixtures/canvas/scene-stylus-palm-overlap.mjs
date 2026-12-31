// Offline trace evaluator. It reports observed overlap and sequence facts only;
// it does not identify palms or prescribe input-device rejection behavior.
const KINDS = new Set(['pen', 'touch', 'mouse', 'eraser']);
const PHASES = new Set(['down', 'move', 'up', 'cancel']);
const DEFAULT_LIMITS = Object.freeze({maxObservations: 2000, maxDiagnostics: 100});

function finiteTime(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError(`${label} must be a nonnegative safe integer`);
  return value;
}

function boundedArray(value, label, limit) {
  if (!Array.isArray(value)) throw new TypeError(`${label} must be an array`);
  if (value.length > limit) throw new RangeError(`${label} exceeds the configured observation bound`);
  return value;
}

function ordered(items, label, normalize) {
  let previous = -1;
  return items.map((item, index) => {
    const value = normalize(item, index);
    if (value.at < previous) throw new TypeError(`${label} must be ordered by at`);
    previous = value.at;
    return value;
  });
}

function contactKey(id, generation) {
  return `${id}:${generation}`;
}

export function evaluateStylusTrace(input, limits = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('trace input must be an object');
  const maxObservations = limits.maxObservations ?? DEFAULT_LIMITS.maxObservations;
  const maxDiagnostics = limits.maxDiagnostics ?? DEFAULT_LIMITS.maxDiagnostics;
  if (!Number.isSafeInteger(maxObservations) || maxObservations < 1 ||
      !Number.isSafeInteger(maxDiagnostics) || maxDiagnostics < 1) {
    throw new RangeError('diagnostic bounds must be positive safe integers');
  }
  const pointerObservations = ordered(boundedArray(input.pointerObservations, 'pointerObservations', maxObservations), 'pointerObservations', (item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !PHASES.has(item.phase) ||
        !Number.isSafeInteger(item.id) || item.id < 0 || !KINDS.has(item.kind)) {
      throw new TypeError(`pointer observation ${index} is invalid`);
    }
    return {at: finiteTime(item.at, `pointer observation ${index} at`), phase: item.phase, id: item.id, kind: item.kind,
      strokeId: item.strokeId};
  });
  const viewportChanges = ordered(boundedArray(input.viewportChanges, 'viewportChanges', maxObservations), 'viewportChanges', (item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        typeof item.dx !== 'number' || !Number.isFinite(item.dx) ||
        typeof item.dy !== 'number' || !Number.isFinite(item.dy)) {
      throw new TypeError(`viewport change ${index} is invalid`);
    }
    return {at: finiteTime(item.at, `viewport change ${index} at`), dx: item.dx, dy: item.dy};
  });
  const strokeSamples = ordered(boundedArray(input.strokeSamples, 'strokeSamples', maxObservations), 'strokeSamples', (item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.strokeId !== 'string' ||
        item.strokeId.length === 0 || !Number.isSafeInteger(item.sequence) || item.sequence < 0) {
      throw new TypeError(`stroke sample ${index} is invalid`);
    }
    return {at: finiteTime(item.at, `stroke sample ${index} at`), strokeId: item.strokeId, sequence: item.sequence};
  });
  if (!Array.isArray(input.intervals) || input.intervals.length > maxObservations) throw new TypeError('intervals must be a bounded array');
  const intervals = input.intervals.map((interval, index) => {
    if (!interval || typeof interval !== 'object' || Array.isArray(interval) || typeof interval.drawingOnly !== 'boolean') {
      throw new TypeError(`interval ${index} is invalid`);
    }
    const start = finiteTime(interval.start, `interval ${index} start`);
    const end = finiteTime(interval.end, `interval ${index} end`);
    if (end < start) throw new TypeError(`interval ${index} ends before it starts`);
    return {start, end, drawingOnly: interval.drawingOnly};
  });
  const coverage = input.coverage;
  if (!coverage || typeof coverage !== 'object' || Array.isArray(coverage) ||
      ['pointer', 'viewport', 'samples'].some(key => typeof coverage[key] !== 'boolean')) {
    throw new TypeError('coverage must explicitly declare pointer, viewport and samples completeness');
  }

  const diagnostics = [];
  let diagnosticOverflow = false;
  function add(diagnostic) {
    if (diagnostics.length >= maxDiagnostics) { diagnosticOverflow = true; return; }
    diagnostics.push(diagnostic);
  }

  const activeById = new Map();
  const generations = new Map();
  const contacts = [];
  const strokes = new Set();
  const activeStrokeIds = new Set();
  for (const [observationIndex, observation] of pointerObservations.entries()) {
    const active = activeById.get(observation.id);
    if (observation.phase === 'down') {
      if (active) throw new TypeError(`pointer ${observation.id} is already active`);
      const generation = (generations.get(observation.id) ?? 0) + 1;
      generations.set(observation.id, generation);
      const contact = {id: observation.id, generation, kind: observation.kind, start: observation.at, end: null,
        startOrder: observationIndex, endOrder: null, status: 'open', strokeId: null};
      if (observation.kind === 'pen') {
        if (typeof observation.strokeId !== 'string' || observation.strokeId.length === 0 || activeStrokeIds.has(observation.strokeId)) {
          throw new TypeError('each pen down needs a nonempty inactive strokeId');
        }
        contact.strokeId = observation.strokeId;
        strokes.add(observation.strokeId);
        activeStrokeIds.add(observation.strokeId);
      }
      contacts.push(contact);
      activeById.set(observation.id, contact);
      continue;
    }
    if (!active) continue; // Late samples after up/cancel cannot reopen an epoch.
    if (active.kind !== observation.kind) throw new TypeError(`pointer ${observation.id} changed kind during a contact`);
    if (observation.phase === 'up' || observation.phase === 'cancel') {
      active.end = observation.at;
      active.endOrder = observationIndex;
      active.status = observation.phase === 'up' ? 'completed' : 'cancelled';
      if (active.strokeId) {
        activeStrokeIds.delete(active.strokeId);
      }
      activeById.delete(observation.id);
    }
  }

  for (const contact of contacts) {
    if (contact.kind !== 'touch') continue;
    for (const pen of contacts) {
      if (pen.kind !== 'pen' || pen.startOrder >= (contact.endOrder ?? Infinity) ||
          contact.startOrder >= (pen.endOrder ?? Infinity)) continue;
      const start = Math.max(contact.start, pen.start);
      const end = Math.min(contact.end ?? Infinity, pen.end ?? Infinity);
      add({type: 'secondary-contact-overlap', strokeId: pen.strokeId, pointerId: contact.id,
        contactGeneration: contact.generation, overlapStart: start, overlapEnd: Number.isFinite(end) ? end : null});
    }
  }

  const nextSequence = new Map();
  for (const sample of strokeSamples) {
    const expected = nextSequence.get(sample.strokeId) ?? 0;
    if (sample.sequence !== expected) {
      add({type: 'sample-sequence-break', strokeId: sample.strokeId, at: sample.at, expected, observed: sample.sequence});
    }
    nextSequence.set(sample.strokeId, sample.sequence + 1);
  }

  for (const interval of intervals) {
    if (!interval.drawingOnly) continue;
    for (const change of viewportChanges) {
      if (change.at >= interval.start && change.at <= interval.end && (change.dx !== 0 || change.dy !== 0)) {
        add({type: 'viewport-displacement-during-drawing-only', at: change.at, dx: change.dx, dy: change.dy,
          intervalStart: interval.start, intervalEnd: interval.end});
      }
    }
  }

  const incompleteSources = Object.entries(coverage).filter(([, complete]) => !complete).map(([source]) => source);
  const incomplete = incompleteSources.length > 0 || diagnosticOverflow ||
    contacts.some(contact => contact.status === 'open');
  if (diagnosticOverflow) add({type: 'diagnostic-overflow', maxDiagnostics});
  return {
    status: incomplete ? 'incomplete' : diagnostics.length === 0 ? 'clean' : 'findings',
    incompleteSources,
    diagnostics,
    diagnosticOverflow,
    contactCount: contacts.length,
    strokeCount: strokes.size,
    observationCount: pointerObservations.length + viewportChanges.length + strokeSamples.length,
  };
}
