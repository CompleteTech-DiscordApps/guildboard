const MAX_POINTS = 2048;
const MAX_COORDINATE = 1_000_000;
const MAX_RADIUS = 10_000;
const MITER_LIMIT = 2;
const CAP_STEPS = 8;
const DOT_STEPS = 16;
const EPSILON = 1e-12;

/**
 * Build a closed outline for a local filled pen preview.
 *
 * Samples are {x, y, radius}; radii are caller-resolved and are not
 * interpolated here. Consecutive duplicate positions collapse to the larger
 * radius. Interior joins use a capped miter and fall back to a bevel, keeping
 * every emitted vertex within twice the local radius of its sample.
 */
export function buildPenOutline(samples) {
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new TypeError('samples must be a nonempty array');
  }
  if (samples.length > MAX_POINTS) {
    throw new RangeError(`samples exceed the ${MAX_POINTS}-point budget`);
  }

  const points = [];
  for (const sample of samples) {
    if (!sample || typeof sample !== 'object' ||
        !Number.isFinite(sample.x) || !Number.isFinite(sample.y) ||
        !Number.isFinite(sample.radius) || sample.radius < 0 || sample.radius > MAX_RADIUS ||
        Math.abs(sample.x) > MAX_COORDINATE || Math.abs(sample.y) > MAX_COORDINATE) {
      throw new RangeError('sample coordinates and radius must be finite and within bounds');
    }
    const last = points.at(-1);
    if (last && Math.hypot(last.x - sample.x, last.y - sample.y) <= EPSILON) {
      last.radius = Math.max(last.radius, sample.radius);
    } else {
      points.push({ x: sample.x, y: sample.y, radius: sample.radius });
    }
  }

  if (points.length === 1) return circle(points[0], DOT_STEPS);

  const segments = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const dx = points[i + 1].x - points[i].x;
    const dy = points[i + 1].y - points[i].y;
    const length = Math.hypot(dx, dy);
    if (length <= EPSILON) continue;
    segments.push({ x: dx / length, y: dy / length });
  }
  if (segments.length === 0) return circle(points[0], DOT_STEPS);

  const left = [];
  const right = [];
  for (let i = 0; i < points.length; i += 1) {
    const incoming = segments[Math.max(0, i - 1)];
    const outgoing = segments[Math.min(i, segments.length - 1)];
    const nIn = { x: -incoming.y, y: incoming.x };
    const nOut = { x: -outgoing.y, y: outgoing.x };
    appendJoin(left, points[i], nIn, nOut, 1);
    appendJoin(right, points[i], nIn, nOut, -1);
  }

  const outline = [...left];
  appendArc(outline, points.at(-1), left.at(-1), right.at(-1), -1);
  outline.push(...right.slice(0, -1).reverse());
  appendArc(outline, points[0], right[0], left[0], -1);

  for (const point of outline) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      throw new RangeError('outline arithmetic exceeded finite bounds');
    }
  }
  return outline;
}

function appendJoin(output, point, nIn, nOut, side) {
  const a = { x: nIn.x * side, y: nIn.y * side };
  const b = { x: nOut.x * side, y: nOut.y * side };
  const sumX = a.x + b.x;
  const sumY = a.y + b.y;
  const sumLength = Math.hypot(sumX, sumY);
  const radius = point.radius;

  if (sumLength > EPSILON && radius > 0) {
    const ux = sumX / sumLength;
    const uy = sumY / sumLength;
    const denominator = ux * b.x + uy * b.y;
    const miterLength = denominator > EPSILON ? radius / denominator : Infinity;
    if (miterLength <= MITER_LIMIT * radius) {
      output.push({ x: point.x + ux * miterLength, y: point.y + uy * miterLength });
      return;
    }
  }

  output.push({ x: point.x + a.x * radius, y: point.y + a.y * radius });
  if (Math.abs(a.x - b.x) > EPSILON || Math.abs(a.y - b.y) > EPSILON) {
    output.push({ x: point.x + b.x * radius, y: point.y + b.y * radius });
  }
}

function appendArc(output, center, from, to, direction) {
  if (center.radius === 0) {
    output.push({ x: center.x, y: center.y });
    return;
  }
  let start = Math.atan2(from.y - center.y, from.x - center.x);
  let end = Math.atan2(to.y - center.y, to.x - center.x);
  if (direction > 0) {
    while (end <= start) end += 2 * Math.PI;
  } else {
    while (end >= start) end -= 2 * Math.PI;
  }
  const sweep = end - start;
  for (let i = 1; i <= CAP_STEPS; i += 1) {
    const angle = start + sweep * i / CAP_STEPS;
    output.push({
      x: center.x + center.radius * Math.cos(angle),
      y: center.y + center.radius * Math.sin(angle),
    });
  }
}

function circle(center, steps) {
  return Array.from({ length: steps }, (_, i) => {
    const angle = 2 * Math.PI * i / steps;
    return {
      x: center.x + center.radius * Math.cos(angle),
      y: center.y + center.radius * Math.sin(angle),
    };
  });
}
