// Local fixture limits. As in scene-stroke-self-contact, use exact binary
// grid units so a tiny gap cannot turn into a contact through cancellation.
const MAX_SAMPLES = 2048;
const MAX_COMPARISONS = 65_536;
const SCALE = 2 ** 128;
// Edges span less than 2^183 grid ticks. Keep enough fractional bits to
// resolve even a one-tick rise on a long edge. Truncating up to 2048 roots
// loses less than 2^-245 ticks in total before conversion to binary64.
const SUBTICKS = 2 ** 256;
const SQUARED_SUBTICKS = BigInt(SUBTICKS) ** 2n;
const LENGTH_SCALE = SCALE * SUBTICKS;

function coordinate(value) {
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) return null;
  const scaled = value * SCALE;
  return Number.isInteger(scaled) ? BigInt(scaled) : null;
}

function squaredDistance(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return dx * dx + dy * dy;
}

function bitLength(positive) {
  return positive.toString(2).length;
}

function lengthSubticks(squared) {
  if (squared === 0n) return 0n;
  const value = squared * SQUARED_SUBTICKS;
  // Integer Newton iteration from an upper bound gives floor(sqrt(value)).
  let root = 1n << BigInt(Math.ceil(bitLength(value) / 2));
  for (;;) {
    const next = (root + value / root) / 2n;
    if (next >= root) return root;
    root = next;
  }
}

function withinTolerance(squaredGap, tolerance) {
  // Compare before rounding the reported root. Only sub-tick tolerances
  // can lose precision here, and those accept coincident endpoints alone.
  if (tolerance >= 2 ** 55) return true; // Beyond the coordinate box diagonal.
  const limit = BigInt(Math.floor(tolerance * LENGTH_SCALE));
  return squaredGap * SQUARED_SUBTICKS <= limit * limit;
}

function turn(a, b, c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function between(a, b, c) {
  return (a <= b && b <= c) || (c <= b && b <= a);
}

// Called only for three collinear points.
function onSegment(a, b, point) {
  return between(a.x, point.x, b.x) && between(a.y, point.y, b.y);
}

function edgeContact(ring, i, j) {
  const a = ring[i];
  const b = ring[(i + 1) % ring.length];
  const c = ring[j];
  const d = ring[(j + 1) % ring.length];
  // Neighbors may share their vertex. After removing forward subdivisions,
  // a collinear turn can only be a retrace, including at the closing seam.
  if (j === i + 1) return turn(a, b, d) === 0n;
  if (i === 0 && j === ring.length - 1) return turn(c, a, b) === 0n;

  const abc = turn(a, b, c);
  const abd = turn(a, b, d);
  const cda = turn(c, d, a);
  const cdb = turn(c, d, b);
  return (abc === 0n && onSegment(a, b, c)) || (abd === 0n && onSegment(a, b, d)) ||
    (cda === 0n && onSegment(c, d, a)) || (cdb === 0n && onSegment(c, d, b)) ||
    (abc * abd < 0n && cda * cdb < 0n);
}

function centroidComponent(moment, divisor) {
  if (moment === 0n) return 0;
  const n = moment < 0n ? -moment : moment;
  const d = divisor < 0n ? -divisor : divisor;
  // The centroid is inside the coordinate bounds, so the shift is nonnegative.
  // Bit lengths give a 53- or 54-bit quotient. Normalize it to 53 bits.
  let shift = 53 + bitLength(d) - bitLength(n);
  let scaled = n << BigInt(shift);
  if (scaled >= (d << 53n)) {
    scaled >>= 1n;
    shift--;
  }
  // Round once to nearest, breaking exact ties toward an even significand.
  let significand = scaled / d;
  const twiceRemainder = 2n * (scaled % d);
  if (twiceRemainder > d || (twiceRemainder === d && significand % 2n === 1n)) {
    significand++;
  }
  const magnitude = Number(significand) * 2 ** -shift;
  return (moment < 0n) !== (divisor < 0n) ? -magnitude : magnitude;
}

function enclosure(ring) {
  // Exact shoelace sums and first moments avoid subtracting rounded products
  // even for a small outline translated far from the scene origin.
  let twiceArea = 0n;
  let momentX = 0n;
  let momentY = 0n;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const cross = a.x * b.y - a.y * b.x;
    twiceArea += cross;
    momentX += (a.x + b.x) * cross;
    momentY += (a.y + b.y) * cross;
  }
  const divisor = 3n * twiceArea * BigInt(SCALE);
  return {
    signedArea: Number(twiceArea) / (2 * SCALE * SCALE),
    centroid: { x: centroidComponent(momentX, divisor), y: centroidComponent(momentY, divisor) },
  };
}

function measureRing(points, metrics, maxComparisons) {
  if (points.length < 3 || points.every(p => turn(points[0], points[1], p) === 0n)) {
    return { ...metrics, status: 'degenerate' };
  }
  const ring = points.filter((point, i) => {
    const prev = points.at(i - 1);
    const next = points[(i + 1) % points.length];
    return turn(prev, point, next) !== 0n || !onSegment(prev, next, point);
  });
  const n = ring.length;
  const requiredComparisons = n * (n - 1) / 2;
  if (requiredComparisons > Math.min(maxComparisons, MAX_COMPARISONS)) {
    return { ...metrics, status: 'incomplete', reason: 'comparison-limit', requiredComparisons };
  }

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      metrics.comparisons++;
      if (edgeContact(ring, i, j)) return { ...metrics, status: 'ambiguous' };
    }
  }
  return { ...metrics, status: 'simple', ...enclosure(ring) };
}

/**
 * Measure a synthetic trace of 1–2048 {x, y} samples. Coordinates must be
 * multiples of 2^-128 with magnitudes at most Number.MAX_SAFE_INTEGER.
 * Pressure and other sample data are ignored. traceLength follows the input.
 * perimeter adds the actual endpoint gap only within closureTolerance (scene
 * units, inclusive). Positive signed area is clockwise with y increasing down.
 *
 * maxComparisons counts unordered edge pairs including neighbors after
 * removing consecutive duplicates and forward collinear subdivisions. Check
 * the entire cost before scanning, with a hard ceiling of 65,536 pairs.
 * Only a simple loop has signedArea and centroid.
 */
export function measureFreehandLoopArea(samples, options) {
  const { closureTolerance, maxComparisons = MAX_COMPARISONS } = options ?? {};
  if (!Number.isFinite(closureTolerance) || closureTolerance < 0) {
    return { status: 'invalid', reason: 'invalid-tolerance' };
  }
  if (!Number.isSafeInteger(maxComparisons) || maxComparisons < 0) {
    return { status: 'invalid', reason: 'invalid-budget' };
  }
  const invalid = { status: 'invalid', reason: 'invalid-geometry' };
  if (!Array.isArray(samples)) return invalid;
  const count = samples.length;
  if (count === 0) return invalid;
  if (count > MAX_SAMPLES) return { status: 'incomplete', reason: 'sample-limit' };

  const points = [];
  let length = 0n;
  for (let i = 0; i < count; i++) {
    const sample = samples[i];
    if (!sample || typeof sample !== 'object' || Array.isArray(sample)) return invalid;
    const x = coordinate(sample.x);
    const y = coordinate(sample.y);
    if (x === null || y === null) return invalid;
    const point = { x, y };
    if (points.length) {
      const squared = squaredDistance(points.at(-1), point);
      if (squared === 0n) continue;
      length += lengthSubticks(squared);
    }
    points.push(point);
  }

  const squaredGap = squaredDistance(points[0], points.at(-1));
  const gap = lengthSubticks(squaredGap);
  const endpointGap = Number(gap) / LENGTH_SCALE;
  const traceLength = Number(length) / LENGTH_SCALE;
  const metrics = { endpointGap, traceLength, perimeter: traceLength, comparisons: 0 };
  if (!withinTolerance(squaredGap, closureTolerance)) return { ...metrics, status: 'open' };
  metrics.perimeter = Number(length + gap) / LENGTH_SCALE;
  // The cyclic ring supplies the closing edge exactly once.
  if (squaredGap === 0n && points.length > 1) points.pop();
  return measureRing(points, metrics, maxComparisons);
}
