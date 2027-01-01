import { scenePointAtClientAnchor } from './viewport-roundtrip.mjs';

export const MAX_TOUCH_SAMPLES = 4096;
const MAX_ID_LENGTH = 128;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const finitePoint = value => record(value) && Number.isFinite(value.x) && Number.isFinite(value.y);
const unmeasurable = reason => ({ status: 'unmeasurable', reason });

function readContact(value) {
  if (!record(value)) return null;
  const { id, generation = 0, x, y } = value;
  const validId = (Number.isSafeInteger(id) && id >= 0) ||
    (typeof id === 'string' && id.length > 0 && id.length <= MAX_ID_LENGTH);
  if (!validId || !Number.isSafeInteger(generation) || generation < 0) return null;
  return { id, generation, x, y };
}

function readPair(pointers) {
  if (!Array.isArray(pointers) || pointers.length !== 2) return null;
  const a = readContact(pointers[0]);
  const b = readContact(pointers[1]);
  return a && b && a.id !== b.id ? [a, b] : null;
}

function readTransform({ viewport, editorOffset }) {
  if (!record(viewport) || !record(editorOffset)) return null;
  const { scrollX, scrollY, zoom } = viewport;
  const { x, y } = editorOffset;
  if (![scrollX, scrollY, zoom, x, y].every(Number.isFinite) || zoom <= 0) return null;
  return { viewport: { scrollX, scrollY, zoom }, editorOffset: { x, y } };
}

// Normalize before taking dot and cross products so the turn is independent
// of the magnitude of the spans, even when their product would overflow.
function span(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length === 0 || !Number.isFinite(length)) return null;
  return { length, x: dx / length, y: dy / length };
}

function turn(from, to) {
  const cross = from.x * to.y - from.y * to.x;
  const dot = from.x * to.x + from.y * to.y;
  const radians = Math.atan2(cross, dot);
  return radians === -Math.PI ? Math.PI : radians;
}

function project(contact, scene, { viewport, editorOffset }) {
  const projected = {
    x: editorOffset.x + (scene.x + viewport.scrollX) * viewport.zoom,
    y: editorOffset.y + (scene.y + viewport.scrollY) * viewport.zoom,
  };
  const residual = { x: contact.x - projected.x, y: contact.y - projected.y };
  return {
    id: contact.id,
    generation: contact.generation,
    scene: { ...scene },
    projected,
    residual,
    distancePx: Math.hypot(residual.x, residual.y),
  };
}

function measure(pair, sample, baseline, index) {
  if (!pair.every(finitePoint)) return unmeasurable('invalid-coordinates');
  const observed = span(pair[0], pair[1]);
  if (!observed) return unmeasurable('invalid-contact-span');
  const transform = readTransform(sample);
  if (!transform) return unmeasurable('invalid-transform');

  let scenes = baseline?.contacts.map(contact => contact.scene);
  if (!scenes) {
    try {
      scenes = pair.map(clientAnchor => scenePointAtClientAnchor({ clientAnchor, ...transform }));
    } catch (error) {
      if (error instanceof RangeError) return unmeasurable('invalid-scene-anchor');
      throw error;
    }
  }

  const contacts = pair.map((contact, i) => project(contact, scenes[i], transform));
  const [a, b] = contacts;
  const projected = span(a.projected, b.projected);
  if (!projected || !Number.isFinite(a.distancePx) || !Number.isFinite(b.distancePx)) {
    return unmeasurable('invalid-projection');
  }

  return {
    status: baseline ? 'measured' : 'baseline',
    baselineIndex: baseline?.baselineIndex ?? index,
    contacts,
    translation: {
      x: a.residual.x / 2 + b.residual.x / 2,
      y: a.residual.y / 2 + b.residual.y / 2,
    },
    observedSpanPx: observed.length,
    projectedSpanPx: projected.length,
    spanErrorPx: observed.length - projected.length,
    angleErrorRad: turn(projected, observed),
  };
}

/**
 * Observe up to MAX_TOUCH_SAMPLES synthetic snapshots in order. Each supplies
 * two pointers [{ id, x, y, generation? }, ...], editorOffset { x, y } and
 * viewport { scrollX, scrollY, zoom }. Coordinates are client pixels with +y
 * down. Client = editorOffset + (scene + scroll) * zoom, for positive zoom.
 *
 * A contact id is a nonnegative safe integer or a string of 1–128 code units.
 * Change its nonnegative safe integer generation (default 0) for reuse without a visible
 * gap. A { type: 'cancel' } row or loss of the unique pair ends the baseline.
 * Bad geometry alone leaves an identified pair's original anchors in place.
 *
 * Each measurable row lists contacts in baseline order. Residuals and span error
 * are observed minus projected in pixels. Translation is the mean residual.
 * The angle turns from projected to observed, clockwise in (-π, π] radians.
 */
export function observeTouchAnchorResiduals(samples) {
  if (!Array.isArray(samples)) throw new TypeError('samples must be an array');
  const count = samples.length;
  if (count > MAX_TOUCH_SAMPLES) throw new RangeError('too many touch samples');

  const rows = [];
  let baseline = null;
  for (let index = 0; index < count; index++) {
    const sample = samples[index];
    const type = record(sample) ? sample.type : null;
    if (type === 'cancel') {
      baseline = null;
      rows.push({ status: 'cancelled' });
      continue;
    }
    let pair = type === undefined || type === 'sample' ? readPair(sample.pointers) : null;
    if (!pair) {
      baseline = null;
      rows.push(unmeasurable('invalid-pair'));
      continue;
    }

    // Check lifetimes before geometry so a bad frame cannot hide a replacement.
    if (baseline) {
      const ordered = baseline.contacts.map(anchor =>
        pair.find(p => p.id === anchor.id && p.generation === anchor.generation));
      if (ordered.every(Boolean)) pair = ordered;
      else baseline = null;
    }
    const row = measure(pair, sample, baseline, index);
    if (row.status === 'baseline') baseline = row;
    rows.push(row);
  }
  return rows;
}
