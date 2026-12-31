// Synthetic fixture limits. Bound raw input independently of the pair budget.
const MAX_SAMPLES = 2048;
const MAX_COORDINATE = 1_000_000;
const MAX_PAIRS = 65_536;
const SCALE = 2 ** 128;

function coordinate(value) {
  // Scaling binary numbers by a power of two preserves the supplied values.
  // Reject finer fractions instead of rounding a near miss onto a segment.
  if (!Number.isFinite(value) || Math.abs(value) > MAX_COORDINATE) return null;
  const scaled = value * SCALE;
  return Number.isInteger(scaled) ? BigInt(scaled) : null;
}

function difference(a, b) {
  return { x: a.x - b.x, y: a.y - b.y };
}

function cross(a, b) {
  return a.x * b.y - a.y * b.x;
}

function normalize(samples) {
  const points = [];
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i];
    const x = coordinate(sample?.x);
    const y = coordinate(sample?.y);
    if (x === null || y === null) return null;
    const point = { x, y };
    const last = points.at(-1);
    if (last && last.x === x && last.y === y) continue;
    if (points.length >= 2) {
      const a = difference(last, points.at(-2));
      const b = difference(point, last);
      // Collapse only forward subdivisions. A turn back is itself evidence.
      if (cross(a, b) === 0n && a.x * b.x + a.y * b.y > 0n) points.pop();
    }
    points.push(point);
  }
  const closed = points.length > 1 && points[0].x === points.at(-1).x && points[0].y === points.at(-1).y;
  const segments = points.slice(1).map((end, index) => ({
    index, start: points[index], delta: difference(end, points[index]),
  }));
  const count = segments.length;
  return { closed, segments, pairs: count * (count - 1) / 2 };
}

// A position is segment index + an exact fraction. Consecutive segments
// therefore agree on the position of their shared vertex.
function position(segment, numerator, denominator) {
  if (denominator < 0n) return position(segment, -numerator, -denominator);
  return { n: BigInt(segment.index) * denominator + numerator, d: denominator };
}

function byPosition(a, b) {
  const delta = a.n * b.d - b.n * a.d;
  return delta < 0n ? -1 : delta > 0n ? 1 : 0;
}

function collinearContact(a, b, adjacent) {
  // Project both intervals onto an axis increasing along the first segment.
  const axis = a.delta.x === 0n ? 'y' : 'x';
  const sign = a.delta[axis] > 0n ? 1n : -1n;
  const length = a.delta[axis] * sign;
  const offset = (b.start[axis] - a.start[axis]) * sign;
  const step = b.delta[axis] * sign;
  const end = offset + step;
  const left = step > 0n ? offset : end;
  const right = step > 0n ? end : offset;
  const lo = left > 0n ? left : 0n;
  const hi = right < length ? right : length;
  if (lo > hi || (lo === hi && adjacent)) return;
  const onA = x => position(a, x, length);
  const onB = x => position(b, x - offset, step);
  if (lo === hi) return { kind: 'touch', visits: [onA(lo), onB(lo)] };
  const backtrack = step < 0n;
  return {
    kind: backtrack ? 'backtrack' : 'overlap',
    visits: [onA(lo), onA(hi), onB(backtrack ? hi : lo), onB(backtrack ? lo : hi)],
  };
}

function contact(a, b, adjacent) {
  const offset = difference(b.start, a.start);
  const determinant = cross(a.delta, b.delta);
  if (determinant === 0n) {
    if (cross(offset, a.delta) !== 0n) return;
    return collinearContact(a, b, adjacent);
  }
  if (adjacent) return;
  const sign = determinant > 0n ? 1n : -1n;
  const denominator = determinant * sign;
  const t = cross(offset, b.delta) * sign;
  const u = cross(offset, a.delta) * sign;
  if (t < 0n || t > denominator || u < 0n || u > denominator) return;
  const interior = t > 0n && t < denominator && u > 0n && u < denominator;
  return {
    kind: interior ? 'crossing' : 'touch',
    visits: [position(a, t, denominator), position(b, u, denominator)],
  };
}

function traversal({ closed, segments }) {
  const contacts = [];
  for (let i = 0; i < segments.length; i++) {
    for (let j = i + 1; j < segments.length; j++) {
      const adjacent = j === i + 1 || (closed && i === 0 && j === segments.length - 1);
      const event = contact(segments[i], segments[j], adjacent);
      if (event) contacts.push(event);
    }
  }

  rankVisits(contacts, closed, segments.length);
  return { closed, events: orderedEvents(contacts) };
}

// Equal positions get the same rank even when reached through different
// pairs of incident segments. The closing vertex is also the first vertex.
function rankVisits(contacts, closed, segmentCount) {
  const visits = contacts.flatMap(event => event.visits);
  if (closed) {
    const end = BigInt(segmentCount);
    for (const visit of visits) {
      if (visit.n === end * visit.d) visit.n = 0n;
    }
  }
  visits.sort(byPosition);
  let rank = -1;
  for (let i = 0; i < visits.length; i++) {
    const visit = visits[i];
    if (i === 0 || byPosition(visits[i - 1], visit) !== 0) rank++;
    visit.rank = rank;
  }
}

function orderedEvents(contacts) {
  const events = [];
  const touches = new Map();
  const covered = new Set();
  const pair = (a, b) => a < b ? [a, b] : [b, a];
  for (const event of contacts) {
    const positions = event.visits.map(v => v.rank);
    const [a, b, c, d] = positions;
    if (event.kind === 'touch') {
      const ordered = pair(a, b);
      touches.set(ordered.join(), { kind: 'touch', visits: ordered });
      continue;
    }
    if (positions.length === 4) {
      // A neighboring segment can report the end of an overlap as a touch.
      // Suppress only that pair of visits, keeping any third visit there.
      const reverse = event.kind === 'backtrack';
      covered.add(pair(a, reverse ? d : c).join());
      covered.add(pair(b, reverse ? c : d).join());
    }
    events.push({ kind: event.kind, visits: positions });
  }
  for (const [key, touch] of touches) {
    if (!covered.has(key)) events.push(touch);
  }
  events.sort((a, b) => {
    for (let i = 0; i < Math.min(a.visits.length, b.visits.length); i++) {
      if (a.visits[i] !== b.visits[i]) return a.visits[i] - b.visits[i];
    }
    return a.visits.length - b.visits.length;
  });
  return events;
}

/**
 * Compare two nonempty arrays of {x, y} samples in the supplied direction.
 * Repeating the first point at the end marks a closed stroke and anchors its
 * seam. A point contact records two visit ranks. A shared interval records
 * the entry and exit of each pass, with the closing vertex identified as zero.
 * The signature ignores distances and sample counts, and retains visit order.
 *
 * Each trace accepts up to 2048 samples with coordinate magnitudes up to
 * 1,000,000, exactly representable in units of 2^-128. maxComparisons counts
 * unordered normalized segment pairs, including neighbors, across both paths.
 * The fixture also caps these pairs at 65,536. Check both limits before
 * scanning. No partial signature accompanies an indeterminate result.
 */
export function compareStrokeSelfContact(original, preview, options) {
  const indeterminate = reason => ({ status: 'indeterminate', reason });
  const budget = options?.maxComparisons;
  if (!Number.isSafeInteger(budget) || budget < 0) return indeterminate('invalid-budget');
  for (const samples of [original, preview]) {
    if (!Array.isArray(samples) || !samples.length) return indeterminate('invalid-geometry');
    if (samples.length > MAX_SAMPLES) return indeterminate('sample-limit');
  }
  const a = normalize(original);
  const b = normalize(preview);
  if (!a || !b) return indeterminate('invalid-geometry');
  const comparisons = a.pairs + b.pairs;
  if (comparisons > Math.min(budget, MAX_PAIRS)) return indeterminate('comparison-limit');
  const before = traversal(a);
  const after = traversal(b);
  const same = before.closed === after.closed && before.events.length === after.events.length &&
    before.events.every(({ kind, visits }, i) => {
      const other = after.events[i];
      return kind === other.kind && visits.every((v, j) => v === other.visits[j]);
    });
  return { status: same ? 'same' : 'changed', comparisons, original: before, preview: after };
}
