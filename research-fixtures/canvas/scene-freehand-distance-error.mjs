// Match the synthetic input limits of scene-stroke-self-contact. These are
// local work and arithmetic limits, independent of any stored stroke schema.
const MAX_VERTICES = 2048;
const MAX_COMPARISONS = 65_536;
const INPUT_SCALE = 2 ** 128;
// Even the smallest input step can be split into 2^16 intervals. Retain
// 64 more bits so a binary64 spacing that could fit is exact in ticks.
// With these limits even a squared cross product stays below 2^950.
const TICKS = INPUT_SCALE * 2 ** 80;

function coordinate(value) {
  if (!Number.isFinite(value) || Math.abs(value) > 1_000_000 || !Number.isInteger(value * INPUT_SCALE)) {
    throw new RangeError('coordinate must be bounded and exactly representable in units of 2^-128');
  }
  return BigInt(value * TICKS);
}

function edge(a, b, index) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return { index, a, dx, dy, squared: dx * dx + dy * dy };
}

function polyline(points) {
  if (!Array.isArray(points)) throw new TypeError('polyline must be an array');
  const count = points.length;
  if (count < 1 || count > MAX_VERTICES) {
    throw new RangeError(`polyline must have between 1 and ${MAX_VERTICES} vertices`);
  }
  const segments = [];
  let first;
  let last;
  for (let i = 0; i < count; i++) {
    const point = points[i];
    if (!point || typeof point !== 'object' || Array.isArray(point)) {
      throw new TypeError('polyline vertices must be objects with x and y coordinates');
    }
    const next = { x: coordinate(point.x), y: coordinate(point.y) };
    if (i === 0) first = next;
    else if (next.x !== last.x || next.y !== last.y) segments.push(edge(last, next, i - 1));
    last = next;
  }
  // A singleton or a run of coincident points still costs one comparison.
  const targets = segments.length ? segments : [edge(first, first, 0)];
  return { first, last, segments, targets };
}

// The source point is (x / parts, y / parts) in scaled coordinates. Keep
// squared distances as fractions so projection, clamping and extrema are exact.
function distanceSquared(x, y, parts, target) {
  const { a, dx, dy, squared } = target;
  let u = x - a.x * parts;
  let v = y - a.y * parts;
  const dot = u * dx + v * dy;
  if (dot >= squared * parts) {
    u -= dx * parts;
    v -= dy * parts;
  } else if (dot > 0n) {
    const cross = u * dy - v * dx;
    return { n: cross * cross, d: squared * parts * parts };
  }
  return { n: u * u + v * v, d: parts * parts };
}

const less = (a, b) => a.n * b.d < b.n * a.d;
const distance = ({ n, d }) => Math.sqrt(Number(n) / Number(d)) / TICKS;
const length = segment => distance({ n: segment.squared, d: 1n });

// Check the rounded root against the exact squared distance. A rounded-down
// observation alone cannot support a continuous upper bound.
function upperTicks({ n, d }) {
  let ticks = Math.ceil(Math.sqrt(Number(n) / Number(d)));
  while (BigInt(ticks) ** 2n * d < n) {
    ticks = Math.ceil(ticks + ticks * Number.EPSILON);
  }
  return BigInt(ticks);
}

function continuousBound(maximum, gap) {
  // Distance to a fixed set is 1-Lipschitz. Every point is within half
  // its sampling interval of an observed endpoint, including at turns.
  const twice = 2n * upperTicks(maximum) + upperTicks(gap);
  let rounded = Number(twice);
  if (BigInt(rounded) < twice) rounded += rounded * Number.EPSILON;
  return rounded / (2 * TICKS);
}

// Search only the affordable range. Even a subnormal request costs at most
// 16 bisections per segment and never determines an allocation size.
function split(segment, spacingTicks, capacity) {
  const fits = count => (spacingTicks * BigInt(count)) ** 2n >= segment.squared;
  if (fits(1)) return { subdivisions: 1, unresolved: false };
  if (!fits(capacity)) return { subdivisions: capacity, unresolved: true };
  let lo = 1;
  let hi = capacity;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid)) hi = mid;
    else lo = mid + 1;
  }
  return { subdivisions: lo, unresolved: false };
}

function measureDirection(source, targets, spacingTicks, budget) {
  const unresolvedIntervals = [];
  if (budget.remaining < 0) {
    for (const segment of source.segments) {
      unresolvedIntervals.push({ segmentIndex: segment.index, length: length(segment), subdivisions: 0 });
    }
    return { samples: 0, sampledMax: null, actualSpacing: null, continuousUpperBound: null, unresolvedIntervals };
  }

  let maximum = { n: 0n, d: 1n };
  let gap = { n: 0n, d: 1n };
  let samples = 0;
  function observe(x, y, parts) {
    let nearest;
    for (const segment of targets) {
      const candidate = distanceSquared(x, y, parts, segment);
      if (!nearest || less(candidate, nearest)) nearest = candidate;
    }
    if (less(maximum, nearest)) maximum = nearest;
    samples++;
  }

  observe(source.first.x, source.first.y, 1n);
  const cost = targets.length;
  for (const segment of source.segments) {
    const capacity = 1 + Math.floor(budget.remaining / cost);
    const { subdivisions, unresolved } = split(segment, spacingTicks, capacity);
    budget.remaining -= (subdivisions - 1) * cost;
    if (unresolved) {
      unresolvedIntervals.push({ segmentIndex: segment.index, length: length(segment), subdivisions });
    }
    const parts = BigInt(subdivisions);
    const interval = { n: segment.squared, d: parts * parts };
    if (less(gap, interval)) gap = interval;
    const { a, dx, dy } = segment;
    for (let k = 1n; k <= parts; k++) {
      observe(a.x * parts + dx * k, a.y * parts + dy * k, parts);
    }
  }
  return {
    samples,
    sampledMax: distance(maximum),
    actualSpacing: distance(gap),
    continuousUpperBound: unresolvedIntervals.length ? null : continuousBound(maximum, gap),
    unresolvedIntervals,
  };
}

/**
 * Measure two nonempty polylines of {x, y} in the same scene units. Compare
 * each sample to every segment of the opposite trace. Endpoint displacement
 * follows the supplied order and is measured independently of the scan.
 *
 * Each polyline can have 1–2048 vertices with coordinate magnitudes up to
 * 1,000,000 representable in steps of 2^-128. The fixture caps the shared
 * maxComparisons at 65,536. Reserve all distinct consecutive vertices, then
 * spend remaining comparisons on interiors in original, candidate order.
 * Each unresolved record represents the whole indexed source segment, with
 * that many equal gaps above maxSpacing (zero means no coverage at all).
 * sampledMax is an observation. Only full coverage at the requested spacing
 * yields a continuous upper bound. Neither value decides acceptable loss.
 */
export function measureFreehandDistanceError(original, candidate, options) {
  const { maxSpacing, maxComparisons } = options ?? {};
  if (!Number.isFinite(maxSpacing) || maxSpacing <= 0) {
    throw new RangeError('maxSpacing must be finite and positive');
  }
  if (!Number.isSafeInteger(maxComparisons) || maxComparisons < 0) {
    throw new RangeError('maxComparisons must be a nonnegative safe integer');
  }
  const a = polyline(original);
  const b = polyline(candidate);
  // No valid segment exceeds the diagonal of the coordinate domain.
  const spacingTicks = BigInt(Math.floor(Math.min(maxSpacing, 3_000_000) * TICKS));
  const comparisonLimit = Math.min(maxComparisons, MAX_COMPARISONS);
  const vertexCost = (a.segments.length + 1) * b.targets.length + (b.segments.length + 1) * a.targets.length;
  const budget = { remaining: comparisonLimit - vertexCost };
  const forward = measureDirection(a, b.targets, spacingTicks, budget);
  const reverse = measureDirection(b, a.targets, spacingTicks, budget);
  const complete = forward.continuousUpperBound !== null && reverse.continuousUpperBound !== null;
  return {
    status: complete ? 'complete' : 'incomplete',
    requestedSpacing: maxSpacing,
    comparisonLimit,
    comparisons: forward.samples * b.targets.length + reverse.samples * a.targets.length,
    endpointDisplacement: { start: length(edge(a.first, b.first)), end: length(edge(a.last, b.last)) },
    originalToCandidate: forward,
    candidateToOriginal: reverse,
    sampledMax: forward.samples ? Math.max(forward.sampledMax, reverse.sampledMax) : null,
    continuousUpperBound: complete ? Math.max(forward.continuousUpperBound, reverse.continuousUpperBound) : null,
  };
}
