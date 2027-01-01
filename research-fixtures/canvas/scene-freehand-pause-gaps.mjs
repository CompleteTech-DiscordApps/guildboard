// Local budgets for synthetic observations in scene coordinates.
const LIMIT = 4096;
const MAX_COORDINATE = 1_000_000;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isPointer = id => (Number.isSafeInteger(id) && id >= 0) ||
  (typeof id === 'string' && id.length > 0 && id.length <= 128);
const isRef = (index, length) => Number.isSafeInteger(index) && index >= 0 && index < length;

function checkList(list, name, remaining = LIMIT) {
  if (!Array.isArray(list) || list.length > remaining) {
    throw new RangeError(`${name} must be an array within the fixture limit`);
  }
}

function checkSamples(samples) {
  let previous = 0;
  for (const sample of samples) {
    if (!isRecord(sample)) throw new RangeError('expected a sample record');
    const { pointerId, timeStamp, x, y, pressure } = sample;
    if (!isPointer(pointerId) || !Number.isFinite(timeStamp) || timeStamp < previous ||
        !Number.isFinite(x) || !Number.isFinite(y) ||
        Math.abs(x) > MAX_COORDINATE || Math.abs(y) > MAX_COORDINATE ||
        (pressure != null && (!Number.isFinite(pressure) || pressure < 0 || pressure > 1))) {
      throw new RangeError('invalid or out-of-order sample');
    }
    previous = timeStamp;
  }
}

function indexContacts(samples, contacts, cancellations) {
  const starts = new Map();
  for (const [contactIndex, contact] of contacts.entries()) {
    if (!isRecord(contact)) throw new RangeError('expected a contact record');
    const { start, end, pointerId, role = 'pen' } = contact;
    if (!isRef(start, samples.length) || !isRef(end, samples.length) || end < start ||
        samples[start].pointerId !== pointerId || samples[end].pointerId !== pointerId ||
        starts.has(start) || (role !== 'pen' && role !== 'navigation')) {
      throw new RangeError('invalid contact interval');
    }
    starts.set(start, { contactIndex, end, role });
  }

  const cuts = new Set();
  for (const event of cancellations) {
    if (!isRecord(event) || !isRef(event.after, samples.length) ||
        samples[event.after].pointerId !== event.pointerId || cuts.has(event.after)) {
      throw new RangeError('invalid cancellation');
    }
    cuts.add(event.after);
  }

  // Prefix counts per pointer let a single rendered edge skip arbitrary
  // samples or whole contacts without rescanning the intervening history.
  const pointers = new Map();
  const indexed = [];
  for (const [sampleIndex, sample] of samples.entries()) {
    const { pointerId, timeStamp, x, y, pressure } = sample;
    const state = pointers.get(pointerId) ?? { lifts: 0, cancels: 0 };
    if (starts.has(sampleIndex)) {
      if (state.active) throw new RangeError('overlapping contacts for one pointer');
      state.active = starts.get(sampleIndex);
      pointers.set(pointerId, state);
    }
    if (!state.active) throw new RangeError('sample outside a contact interval');
    const { contactIndex, role, end } = state.active;
    indexed.push({
      lifts: state.lifts, cancels: state.cancels,
      point: { sampleIndex, contactIndex, pointerId, role, timeStamp, x, y, pressure: pressure ?? null },
    });

    if (cuts.has(sampleIndex)) {
      if (role === 'after-cancel') throw new RangeError('contact already cancelled');
      state.active.role = 'after-cancel';
      state.cancels++;
    }
    if (sampleIndex === end) {
      if (state.active.role !== 'after-cancel') state.lifts++;
      state.active = null;
    }
  }
  return indexed;
}

function interruptions(a, b) {
  if (a.point.pointerId !== b.point.pointerId) return ['pointer-change'];
  const reasons = [];
  if (a.lifts !== b.lifts) reasons.push('lift');
  // A stale tail after a cancel cannot connect to a fresh contact either.
  if (a.cancels !== b.cancels || (a.point.role === 'after-cancel') !== (b.point.role === 'after-cancel')) {
    reasons.push('cancel');
  }
  return reasons;
}

/**
 * Audit rendered polylines against ordered pointer-batches.mjs confirmed
 * samples tagged with pointerId. Each contact covers inclusive [start, end]
 * sample indices for its pointer only. Include navigation with role 'navigation'.
 * Each sample belongs to exactly one contact. A cancellation {pointerId, after}
 * cuts immediately after that pointer's indicated sample, replacing the lift.
 * Any remaining samples in that interval are marked 'after-cancel'.
 *
 * Each run lists zero-based source indices in rendered order. Only neighbors
 * within that run form an edge, even when positions or timestamps coincide.
 * A pointer change has no shared history to compare. For the same pointer
 * report every kind of break crossed, once per segment.
 *
 * Previews describe observed geometry independently of bridge findings.
 * Missing pressure is null. Zero vertices across all runs means no observations.
 * Bound each list and the total rendered vertex count to 4096. Coordinate
 * magnitudes are limited to 1,000,000 scene units.
 */
export function auditFreehandPauseGaps({ samples, contacts, cancellations = [], runs }) {
  checkList(samples, 'samples');
  checkList(contacts, 'contacts');
  checkList(cancellations, 'cancellations');
  checkList(runs, 'runs');
  checkSamples(samples);
  const indexed = indexContacts(samples, contacts, cancellations);
  const bridges = [];
  const previews = [];
  let vertices = 0;
  for (const [runIndex, run] of runs.entries()) {
    checkList(run, 'rendered vertices', LIMIT - vertices);
    vertices += run.length;
    const points = [];
    let kind = run.length ? 'stationary' : 'empty';
    for (const [i, to] of run.entries()) {
      if (!isRef(to, samples.length)) throw new RangeError('invalid rendered sample reference');
      const point = indexed[to].point;
      if (i > 0) {
        const from = run[i - 1];
        const reasons = interruptions(indexed[from], indexed[to]);
        if (reasons.length) bridges.push({ runIndex, segmentIndex: i - 1, from, to, reasons });
        if (point.x !== points[0].x || point.y !== points[0].y) kind = 'moving';
      }
      points.push({ ...point });
    }
    previews.push({ kind, points });
  }
  return { status: vertices ? 'analyzed' : 'no-observations', previews, bridges };
}
