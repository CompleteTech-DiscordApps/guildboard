import { buildPenOutline } from './pen-outline.mjs';

const MAX_SAMPLES = 2048;
// At most two bevel vertices per side per sample, plus two eight-step caps.
const MAX_VERTICES = 4 * MAX_SAMPLES + 16;
const MAX_TOLERANCE_PX = 64;
const GRID_SCALE = 2 ** 128;

function requireFields(value, name, fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${name} must be an object`);
  }
  for (const field of fields) {
    if (!Object.hasOwn(value, field)) throw new TypeError(`${name}.${field} is required`);
  }
}

function point(value, name) {
  requireFields(value, name, ['x', 'y']);
  const { x, y } = value;
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new RangeError(`${name} must have finite x and y`);
  }
  return { x, y };
}

// Use the same 2^-128 grid as the other freehand fixtures when it is exact.
// For finer fractions or very large inputs, every finite binary64 value is
// an integer multiple of 2^-1074. Split the scaling to avoid overflow.
const onGrid = value => Number.isInteger(value * GRID_SCALE);
const gridTicks = value => BigInt(value * GRID_SCALE);

function fullPrecisionTicks(value) {
  if (Number.isInteger(value)) return BigInt(value) << 1074n;
  const half = value * 2 ** 537;
  return Number.isInteger(half) ? BigInt(half) << 537n : BigInt(half * 2 ** 537);
}

function validateQuery(clientPoint, options) {
  const client = point(clientPoint, 'clientPoint');
  requireFields(options, 'options', ['zoom', 'offset', 'fillRule', 'tolerancePx']);
  const { zoom, offset, fillRule, tolerancePx } = options;
  const origin = point(offset, 'offset');
  if (!Number.isFinite(zoom) || zoom <= 0) throw new RangeError('zoom must be finite and positive');
  if (fillRule !== 'nonzero' && fillRule !== 'evenodd') {
    throw new TypeError('fillRule must be nonzero or evenodd');
  }
  if (!Number.isFinite(tolerancePx) || tolerancePx < 0 || tolerancePx > MAX_TOLERANCE_PX) {
    throw new RangeError(`tolerancePx must be between 0 and ${MAX_TOLERANCE_PX}`);
  }
  return { client, zoom, offset: origin, fillRule, tolerancePx };
}

function project(outline, { client, zoom, offset, tolerancePx }) {
  const count = Array.isArray(outline) ? outline.length : 0;
  if (count < 3 || count > MAX_VERTICES) {
    throw new RangeError(`outline must contain 3 to ${MAX_VERTICES} vertices`);
  }
  // Snapshot every projected vertex before any early hit.
  const vertices = [];
  let fitsGrid = onGrid(client.x) && onGrid(client.y) && onGrid(tolerancePx);
  for (let i = 0; i < count; i++) {
    if (!Object.hasOwn(outline, i)) throw new TypeError('missing outline vertex');
    const vertex = point(outline[i], 'outline vertex');
    const x = vertex.x * zoom + offset.x;
    const y = vertex.y * zoom + offset.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new RangeError('outline projection must be finite');
    }
    fitsGrid &&= onGrid(x) && onGrid(y);
    vertices.push({ x, y });
  }
  // Translate the pointer to the origin without losing a near miss to rounding.
  const ticks = fitsGrid ? gridTicks : fullPrecisionTicks;
  const px = ticks(client.x);
  const py = ticks(client.y);
  for (const vertex of vertices) {
    vertex.x = ticks(vertex.x) - px;
    vertex.y = ticks(vertex.y) - py;
  }
  return { vertices, toleranceSquared: ticks(tolerancePx) ** 2n };
}

function classify(outline, query) {
  const { vertices, toleranceSquared } = project(outline, query);
  let winding = 0;
  let near = false;
  let a = vertices.at(-1);
  for (const b of vertices) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const cross = a.x * b.y - a.y * b.x;

    // Clamp the origin's projection to the segment. Repeated vertices and
    // zero-radius dots take the first endpoint branch, with no division.
    const dot = -(a.x * dx + a.y * dy);
    const lengthSquared = dx * dx + dy * dy;
    if (dot <= 0n || dot >= lengthSquared) {
      const end = dot <= 0n ? a : b;
      const squared = end.x * end.x + end.y * end.y;
      if (squared === 0n) return { hit: true, kind: 'boundary' };
      if (squared <= toleranceSquared) near = true;
    } else {
      if (cross === 0n) return { hit: true, kind: 'boundary' };
      // Squared perpendicular distance is cross² / lengthSquared.
      if (toleranceSquared > 0n && cross * cross <= toleranceSquared * lengthSquared) near = true;
    }

    // Half-open y intervals count a shared crossing once. Horizontal edges
    // contribute distance but never winding. The parity of winding is evenodd.
    if (a.y <= 0n && b.y > 0n && cross > 0n) winding++;
    if (b.y <= 0n && a.y > 0n && cross < 0n) winding--;
    a = b;
  }
  const inside = query.fillRule === 'nonzero' ? winding !== 0 : winding % 2 !== 0;
  if (inside) return { hit: true, kind: 'interior' };
  return near ? { hit: true, kind: 'tolerance-only' } : { hit: false, kind: 'miss' };
}

/**
 * Test one client {x, y} against an implicitly closed scene-space outline.
 * All options are required. Map each vertex by client = scene * zoom + offset
 * with {x, y} offset in CSS pixels. fillRule is 'nonzero' or 'evenodd'.
 * tolerancePx is inclusive from 0 to 64 CSS pixels. An edge or vertex is a
 * boundary hit even for collapsed segments. Only an exterior point can be
 * tolerance-only. Returns {hit, kind} with kind 'interior', 'boundary',
 * 'tolerance-only' or 'miss'. Invalid input throws before the hit scan.
 */
export function hitTestPenOutline(outline, clientPoint, options) {
  return classify(outline, validateQuery(clientPoint, options));
}

/** Same query for up to 2048 {x, y, radius} samples with caller-resolved radii. */
export function hitTestPenFill(samples, clientPoint, options) {
  const request = validateQuery(clientPoint, options);
  const count = Array.isArray(samples) ? samples.length : 0;
  if (count < 1 || count > MAX_SAMPLES) {
    throw new RangeError(`samples must contain 1 to ${MAX_SAMPLES} points`);
  }
  const stroke = [];
  for (let i = 0; i < count; i++) {
    if (!Object.hasOwn(samples, i)) throw new TypeError('missing sample');
    const sample = samples[i];
    const { x, y } = point(sample, 'sample');
    if (!Object.hasOwn(sample, 'radius')) throw new TypeError('sample.radius is required');
    stroke.push({ x, y, radius: sample.radius });
  }
  // The preview builder owns the sample bounds, duplicate collapse and joins.
  return classify(buildPenOutline(stroke), request);
}
