// Local fixture bounds, including a separate cap on the product of both inputs.
const MAX_SHAPES = 256;
const MAX_SAMPLES = 2048;
const MAX_EDGE_CHECKS = 65_536;
const coordinate = value => Number.isFinite(value) && Math.abs(value) <= 1_000_000;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const refused = reason => ({ supported: false, reason });

function validShape(shape) {
  if (!record(shape)) return false;
  const { type, x, y, width, height, rotationRadians = 0, strokeWidth, filled = false } = shape;
  return (type === 'rectangle' || type === 'diamond') &&
    coordinate(x) && coordinate(y) && coordinate(width) && width >= 0 &&
    coordinate(height) && height >= 0 &&
    Number.isFinite(rotationRadians) && Math.abs(rotationRadians) <= 2 * Math.PI &&
    Number.isFinite(strokeWidth) && strokeWidth >= 0 && strokeWidth <= 100 &&
    typeof filled === 'boolean' && shape.boundTextId == null && shape.containerId == null &&
    shape.startBinding == null && shape.endBinding == null &&
    (shape.boundElements == null || (Array.isArray(shape.boundElements) && !shape.boundElements.length));
}

function outline({ type, x, y, width, height, rotationRadians = 0 }) {
  const a = width / 2;
  const b = height / 2;
  const cos = Math.cos(rotationRadians);
  const sin = Math.sin(rotationRadians);
  const corners = type === 'rectangle'
    ? [[-a, -b], [a, -b], [a, b], [-a, b]]
    : [[0, -b], [a, 0], [0, b], [-a, 0]];
  return corners.map(([u, v]) => ({
    x: x + a + u * cos - v * sin,
    y: y + b + u * sin + v * cos,
  }));
}

function include(span, x) {
  span.lo = Math.min(span.lo, x);
  span.hi = Math.max(span.hi, x);
}

// In sweep coordinates the eraser center travels along y = 0. Intersect
// that axis with a finite side, optionally offset by its unit normal times
// the reach. The ends of a collinear side are already covered by its disks.
function crossAxis(span, a, b, offsetX = 0, offsetY = 0) {
  if (a.y === b.y) return;
  const fraction = -(a.y + offsetY) / (b.y - a.y);
  if (fraction >= 0 && fraction <= 1) {
    include(span, a.x + fraction * (b.x - a.x) + offsetX);
  }
}

function includeDisk(span, { x, y }, reach, tolerance) {
  const distance = Math.abs(y);
  if (distance > reach + tolerance) return;
  // Near tangency the square root would magnify rotation error into a
  // spurious interval. Treat both sides of the tolerance band alike.
  const halfChord = reach - distance <= tolerance
    ? 0
    : Math.sqrt((reach - distance) * (reach + distance));
  include(span, x - halfChord);
  include(span, x + halfChord);
}

// The radius-expanded edge is convex. Its intersection with the sweep
// line is one interval bounded by the two parallel sides and round caps.
function edgeSpan(a, b, reach, tolerance, sweepLength) {
  const span = { lo: Infinity, hi: -Infinity };
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  const ux = length ? dx / length : 0;
  const uy = length ? dy / length : 0;

  // At sweep endpoints measure distance directly. A nearly parallel side
  // can move its axis intercept a long way for a tiny error in distance.
  const touches = x => {
    const along = Math.max(0, Math.min(length, (x - a.x) * ux - a.y * uy));
    return Math.hypot(x - a.x - along * ux, a.y + along * uy) <= reach + tolerance;
  };
  if (touches(0)) include(span, 0);
  if (!sweepLength) return span;
  if (touches(sweepLength)) include(span, sweepLength);
  includeDisk(span, a, reach, tolerance);
  includeDisk(span, b, reach, tolerance);
  if (length > 0) {
    const nx = -uy * reach;
    const ny = ux * reach;
    crossAxis(span, a, b, nx, ny);
    crossAxis(span, a, b, -nx, -ny);
  }
  return span;
}

function sweepSegment(start, end, vertices, reach, filled) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  // A stationary sample can use any axis and clips to the single point 0.
  const ux = length ? dx / length : 1;
  const uy = length ? dy / length : 0;
  const scale = Math.max(1, length, reach, Math.abs(start.x), Math.abs(start.y),
    Math.abs(end.x), Math.abs(end.y), ...vertices.map(p => Math.max(Math.abs(p.x), Math.abs(p.y))));
  const tolerance = 8 * Number.EPSILON * scale;
  const local = vertices.map(p => {
    const x = p.x - start.x;
    const y = p.y - start.y;
    const height = y * ux - x * uy;
    return { x: x * ux + y * uy, y: Math.abs(height) <= tolerance ? 0 : height };
  });

  const spans = [];
  const add = ({ lo, hi }, edge) => {
    if (hi < -tolerance || lo > length + tolerance) return;
    const clamp = x => x <= tolerance ? 0 : x >= length - tolerance ? length : x;
    spans.push({ lo: clamp(lo), hi: clamp(hi), edge });
  };
  const inside = { lo: Infinity, hi: -Infinity };
  for (let i = 0; i < 4; i++) {
    const a = local[i];
    const b = local[(i + 1) % 4];
    add(edgeSpan(a, b, reach, tolerance, length), i);
    if (filled) crossAxis(inside, a, b);
  }
  // The outline already accounts for the disk approaching from outside.
  // Only a center strictly inside a filled polygon adds interior evidence.
  if (filled && local.some(p => p.y < 0) && local.some(p => p.y > 0) &&
      inside.lo < length - tolerance && inside.hi > tolerance) {
    add(inside, null);
  }
  spans.sort((a, b) => a.lo - b.lo);
  return { spans, length, tolerance };
}

function visits(shape, shapeIndex, path, radius) {
  const vertices = outline(shape);
  const reach = radius + shape.strokeWidth / 2;
  const filled = Object.hasOwn(shape, 'filled') && shape.filled === true &&
    shape.width > 0 && shape.height > 0;
  const contacts = [];
  for (let i = 0; i < Math.max(1, path.length - 1); i++) {
    const start = path[i];
    const end = path[i + 1] ?? start;
    const { spans, length, tolerance } = sweepSegment(start, end, vertices, reach, filled);
    const preview = distance => {
      const t = length ? distance / length : 0;
      return {
        position: i + t,
        x: start.x + (end.x - start.x) * t,
        y: start.y + (end.y - start.y) * t,
      };
    };
    // Continue the previous visit only if it reached the shared sample.
    let previousEnd = contacts.at(-1)?.exit.position === i ? 0 : -Infinity;
    for (const { lo, hi, edge } of spans) {
      let hit = contacts.at(-1);
      if (lo > previousEnd + tolerance) {
        hit = { shapeIndex, enter: preview(lo), exit: preview(hi), edges: [], interior: false };
        contacts.push(hit);
      } else if (hi > previousEnd) {
        hit.exit = preview(hi);
      }
      previousEnd = Math.max(previousEnd, hi);
      if (edge === null) hit.interior = true;
      else if (!hit.edges.includes(edge)) hit.edges.push(edge);
    }
  }
  for (const hit of contacts) hit.edges.sort((a, b) => a - b);
  return contacts;
}

/**
 * Observe a round eraser following scene {x, y} samples. Shapes use the
 * unrotated top left, width, height, center rotationRadians (default 0),
 * strokeWidth and optional filled boolean. Only an explicit true enables the
 * interior. Collapsed outlines have no interior and retain their edge indices.
 * Supply unbound rectangles or diamonds. Edges run clockwise in screen
 * coordinates from the top left (rectangle) or top vertex (diamond).
 *
 * One preview per continuous visit, ordered by entry then input shape index.
 * Position is the segment index plus its fraction after collapsing consecutive
 * repeated points. Edges are unique sorted indices. The interior flag records
 * a center strictly inside a filled shape at some point during that visit.
 * Entry and exit coordinates are eraser centers. Tangency counts within
 * eight times Number.EPSILON scaled by scene coordinates, reach and length.
 * These observations make no editing or deletion decision.
 *
 * Use at most 256 shapes, 1–2048 samples and 65,536 raw segment/edge pairs.
 * Positions, sizes and radius are bounded by 1,000,000 scene units in
 * magnitude, rotation by one turn and stroke width by 100. Invalid inputs
 * return an unsupported reason without any partial observations.
 */
export function observeEraserShapeContacts(shapes, samples, radius) {
  if (!Array.isArray(shapes)) return refused('invalid-shapes');
  if (!Array.isArray(samples) || !samples.length) return refused('invalid-samples');
  if (!coordinate(radius) || radius < 0) return refused('invalid-radius');
  if (shapes.length > MAX_SHAPES) return refused('shape-limit');
  if (samples.length > MAX_SAMPLES) return refused('sample-limit');
  if (4 * shapes.length * Math.max(1, samples.length - 1) > MAX_EDGE_CHECKS) {
    return refused('comparison-limit');
  }

  for (const shape of shapes) if (!validShape(shape)) return refused('invalid-shape');
  const path = [];
  for (const sample of samples) {
    if (!record(sample) || !coordinate(sample.x) || !coordinate(sample.y)) {
      return refused('invalid-samples');
    }
    const last = path.at(-1);
    if (!last || last.x !== sample.x || last.y !== sample.y) path.push(sample);
  }
  const contacts = shapes.flatMap((shape, index) => visits(shape, index, path, radius));
  contacts.sort((a, b) => a.enter.position - b.enter.position || a.shapeIndex - b.shapeIndex);
  return { supported: true, contacts };
}
