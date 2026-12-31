import { previewPathVertexEdit } from './path-anchors.mjs';

const turn = 2 * Math.PI;
const sceneTolerance = 1e-9;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const refuse = reason => ({ supported: false, reason });
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const finitePoint = value => record(value) && Number.isFinite(value.x) && Number.isFinite(value.y);

// Use the same box pivot and local point convention as previewPathVertexEdit.
function sceneEndpoints({ x, y, width, height, angle, points }) {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return points.map(point => {
    const dx = x + point.x - cx;
    const dy = y + point.y - cy;
    return { x: cx + c * dx - s * dy, y: cy + s * dx + c * dy };
  });
}

function snapDirection(angle, step, previous, tolerance) {
  if (step >= turn) return 0;
  if (angle < 0) angle += turn;
  // Division can round up just past an integer even when the final
  // multiple lands on zero. Never give that duplicate its own sector.
  let lastIndex = Math.ceil(turn / step) - 1;
  if (lastIndex * step >= turn) lastIndex -= 1;
  const last = lastIndex * step;
  const epsilon = Math.min(Number.EPSILON * turn, step * 1e-9);

  // Extend the previous sector on both sides, including through zero.
  // When step does not divide a turn, the last gap is shorter.
  if (previous !== null && tolerance > 0) {
    let offset = angle - previous;
    if (offset > Math.PI) offset -= turn;
    if (offset < -Math.PI) offset += turn;
    const gap = (previous === 0 && offset < 0) || (previous === last && offset > 0)
      ? turn - last : step;
    if (Math.abs(offset) <= gap / 2 + tolerance + epsilon) return previous;
  }

  const index = Math.min(Math.floor(angle / step), lastIndex);
  const lower = index * step;
  const upper = index === lastIndex ? turn : (index + 1) * step;
  const nearest = angle - lower + epsilon >= upper - angle ? upper : lower;
  return nearest === turn || nearest === 0 ? 0 : nearest;
}

/**
 * Preview one drag sample against the original unbound segment. index is 0
 * (start) or 1 (end), pointer is in scene units, and all angles are radians.
 * Rays start at +x and increase toward +y in [0, 2π). Midpoint ties advance
 * to the next ray, wrapping the last ray to zero. Pass the returned snap as
 * previousSnap for the same drag and step. A positive releaseTolerance holds
 * it through the midpoint plus that margin, inclusive. Disabling the modifier
 * or reaching the anchor returns snap: null and clears directional history.
 */
export function previewPathAngleLock(element, drag) {
  if (!record(drag)) return refuse('invalid-drag');
  const { index, pointer, step, enabled = true, previousSnap = null, releaseTolerance = 0 } = drag;
  if ((index !== 0 && index !== 1) || !finitePoint(pointer) || typeof enabled !== 'boolean' ||
      !Number.isFinite(step) || step <= 0 || !Number.isSafeInteger(Math.ceil(turn / step)) ||
      !Number.isFinite(releaseTolerance) || releaseTolerance < 0 ||
      (previousSnap !== null && (!Number.isFinite(previousSnap) || previousSnap < 0 ||
        previousSnap >= turn || Math.round(previousSnap / step) * step !== previousSnap))) {
    return refuse('invalid-drag');
  }

  if (!record(element)) return refuse('invalid-geometry');
  const { type, points, width, height, angle, boundElements } = element;
  if ((type !== 'line' && type !== 'arrow') || element.elbowed ||
      !Array.isArray(points) || points.length !== 2) return refuse('path-type-unsupported');
  if (element.startBinding != null || element.endBinding != null ||
      (boundElements != null && (!Array.isArray(boundElements) || boundElements.length !== 0))) {
    return refuse('bindings-unsupported');
  }
  if (!finitePoint(element) || !finitePoint(points[0]) || !finitePoint(points[1]) ||
      ![width, height, angle].every(Number.isFinite) || width < 0 || height < 0) {
    return refuse('invalid-geometry');
  }
  const before = sceneEndpoints(element);
  if (!before.every(finitePoint)) return refuse('invalid-geometry');
  const anchor = before[1 - index];
  const dx = pointer.x - anchor.x;
  const dy = pointer.y - anchor.y;
  const radius = Math.hypot(dx, dy);
  if (!Number.isFinite(radius)) return refuse('invalid-geometry');

  const snap = enabled && radius > 0
    ? snapDirection(Math.atan2(dy, dx), step, previousSnap, releaseTolerance)
    : null;
  const point = snap === null ? pointer : {
    x: anchor.x + radius * Math.cos(snap),
    y: anchor.y + radius * Math.sin(snap),
  };
  if (!finitePoint(point)) return refuse('invalid-geometry');
  const preview = previewPathVertexEdit(element, { kind: 'move', index, point });
  if (!preview.supported) return preview;

  // Finite coordinates alone do not guarantee the rebased box can represent
  // both targets. Reject drift over 1e-9 scene units at either endpoint.
  const after = sceneEndpoints(preview.element);
  if (!after.every(finitePoint) || distance(after[1 - index], anchor) > sceneTolerance ||
      distance(after[index], point) > sceneTolerance || Math.abs(distance(...after) - radius) > sceneTolerance) {
    return refuse('invalid-geometry');
  }
  return { ...preview, snap };
}
