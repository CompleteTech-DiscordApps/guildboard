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
// that axis with a finite side offset by its unit normal times
// the reach. The ends of a collinear side are already covered by its disks.
function crossAxis(span, a, b, offsetX, offsetY) {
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

// Clip the sample segment to the strict interior of all four half-planes.
// Signed distance to a clockwise screen-space edge is positive inside and
// varies linearly between samples. Exclude the roundoff band at each edge.
function interiorSpan(vertices, start, end, length, tolerance) {
  // Only edge crossings impose open bounds. A strictly inside endpoint
  // still counts if a crossing fraction rounds to that same endpoint.
  let lo = -Infinity;
  let hi = Infinity;
  for (const [i, a] of vertices.entries()) {
    const b = vertices[(i + 1) % vertices.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const margin = tolerance * Math.hypot(dx, dy);
    const clearance = p => dx * (p.y - a.y) - dy * (p.x - a.x) - margin;
    const from = clearance(start);
    const to = clearance(end);
    if (from <= 0 && to <= 0) return null;
    if (from <= 0) lo = Math.max(lo, -from / (to - from));
    if (to <= 0) hi = Math.min(hi, from / (from - to));
    if (lo >= hi) return null;
  }
  return { lo: Math.max(0, lo) * length, hi: Math.min(1, hi) * length };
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

  // Even when the tolerance bands overlap, preserve the two distinct
  // endpoints. At the midpoint give each bound its own end of the sweep.
  const snap = Math.min(tolerance, length / 2);
  const spans = [];
  const add = ({ lo, hi }, edge) => {
    if (hi < -tolerance || lo > length + tolerance) return;
    lo = lo <= snap ? 0 : lo >= length - snap ? length : lo;
    hi = hi >= length - snap ? length : hi <= snap ? 0 : hi;
    spans.push({ lo, hi, edge });
  };
  for (let i = 0; i < 4; i++) {
    const a = local[i];
    const b = local[(i + 1) % 4];
    add(edgeSpan(a, b, reach, tolerance, length), i);
  }
  const inside = filled && interiorSpan(vertices, start, end, length, tolerance);
  if (inside) {
    // The expanded filled polygon is convex. Connect the strict interior
    // to the edge hits across the roundoff band even at zero reach.
    for (const { lo, hi } of spans) {
      include(inside, lo);
      include(inside, hi);
    }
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
  let hit;
  for (let i = 0; i < Math.max(1, path.length - 1); i++) {
    const start = path[i];
    const end = path[i + 1] ?? start;
    const { spans, length, tolerance } = sweepSegment(start, end, vertices, reach, filled);
    const preview = distance => {
      const t = length ? distance / length : 0;
      if (t === 1) return { position: i + 1, x: end.x, y: end.y };
      return {
        position: i + t,
        x: start.x + (end.x - start.x) * t,
        y: start.y + (end.y - start.y) * t,
      };
    };
    let previousEnd = hit ? 0 : -Infinity;
    for (const { lo, hi, edge } of spans) {
      if (lo > previousEnd + tolerance) {
        // A point contact takes its exit from the entry after resolving ties.
        hit = {
          shapeIndex, enter: preview(lo), exit: hi > lo ? preview(hi) : null,
          edges: [], interior: false,
        };
        contacts.push({ segment: i, distance: lo, tolerance, hit });
      } else if (hi > previousEnd) {
        hit.exit = preview(hi);
      }
      previousEnd = Math.max(previousEnd, hi);
      if (edge === null) hit.interior = true;
      else if (!hit.edges.includes(edge)) hit.edges.push(edge);
    }
    // Continue only if the interval reached the shared sample.
    if (previousEnd < length) hit = undefined;
  }
  return contacts;
}

function orderedContacts(entries) {
  // Near-equality isn't transitive. Compare distances to the first entry
  // of each group in scene units, before sorting ties by input index.
  const byTravel = (a, b) => a.segment - b.segment || a.distance - b.distance;
  entries.sort(byTravel);
  let first;
  for (const entry of entries) {
    const { hit } = entry;
    if (!first || first.segment !== entry.segment ||
        entry.distance - first.distance > Math.max(first.tolerance, entry.tolerance)) {
      first = entry;
    } else {
      entry.distance = first.distance;
      hit.enter = { ...first.hit.enter };
    }
    hit.exit ??= { ...hit.enter };
    hit.edges.sort((a, b) => a - b);
  }
  entries.sort((a, b) => byTravel(a, b) || a.hit.shapeIndex - b.hit.shapeIndex);
  return entries.map(entry => entry.hit);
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
 * Ties on one segment share the earliest entry within roundoff.
 * Position is the segment index plus its fraction after collapsing consecutive
 * repeated points. Edges are unique sorted indices. The interior flag requires
 * the center to pass strictly inside a filled shape beyond the roundoff band.
 * Entry and exit coordinates are eraser centers. Tangency counts within that
 * band of eight times Number.EPSILON scaled by scene coordinates, reach and length.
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
  const entries = shapes.flatMap((shape, index) => visits(shape, index, path, radius));
  return { supported: true, contacts: orderedContacts(entries) };
}
