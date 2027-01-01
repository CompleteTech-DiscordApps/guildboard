const MAX_SAMPLES = 2048;
const MAX_NEIGHBORS = 2048;
const MAX_COORDINATE = 1_000_000;
const MAX_PAIRS = 65_536;
const SCALE = 2 ** 128;

function integer(value) {
  if (!Number.isFinite(value) || Math.abs(value) > MAX_COORDINATE) return null;
  const scaled = value * SCALE;
  return Number.isInteger(scaled) ? BigInt(scaled) : null;
}

function subtract(a, b) {
  return { x: a.x - b.x, y: a.y - b.y };
}

function cross(a, b) {
  return a.x * b.y - a.y * b.x;
}

function gcd(a, b) {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a;
}

function fraction(n, d) {
  if (d < 0n) [n, d] = [-n, -d];
  const divisor = gcd(n, d);
  return { n: n / divisor, d: d / divisor };
}

function at(segment, n, d) {
  const t = fraction(n, d);
  return fraction(BigInt(segment.index) * t.d + t.n, t.d);
}

function compare(a, b) {
  const delta = a.n * b.d - b.n * a.d;
  return delta < 0n ? -1 : delta > 0n ? 1 : 0;
}

function key(position) {
  return `${position.n}/${position.d}`;
}

function normalise(samples) {
  if (!Array.isArray(samples) || !samples.length || samples.length > MAX_SAMPLES) return null;
  const points = [];
  for (const sample of samples) {
    const x = integer(sample?.x);
    const y = integer(sample?.y);
    if (x === null || y === null) return null;
    const point = { x, y };
    const last = points.at(-1);
    if (last && last.x === x && last.y === y) continue;
    if (points.length >= 2) {
      const first = subtract(last, points.at(-2));
      const next = subtract(point, last);
      if (cross(first, next) === 0n && first.x * next.x + first.y * next.y > 0n) points.pop();
    }
    points.push(point);
  }
  const segments = points.slice(1).map((end, index) => ({
    index,
    start: points[index],
    delta: subtract(end, points[index]),
  }));
  return { segments };
}

function makePointEvent(a, b, t, td, u, ud) {
  const aVertex = t === 0n || t === td;
  const bVertex = u === 0n || u === ud;
  return {
    kind: aVertex && bVertex ? 'shared-vertex' : aVertex || bVertex ? 'endpoint-touch' : 'crossing',
    a: at(a, t, td),
    b: at(b, u, ud),
  };
}

function intersect(a, b) {
  const offset = subtract(b.start, a.start);
  const determinant = cross(a.delta, b.delta);
  if (determinant !== 0n) {
    const t = cross(offset, b.delta);
    const u = cross(offset, a.delta);
    const sign = determinant > 0n ? 1n : -1n;
    const d = determinant * sign;
    const tn = t * sign;
    const un = u * sign;
    if (tn < 0n || tn > d || un < 0n || un > d) return [];
    return [makePointEvent(a, b, tn, d, un, d)];
  }
  if (cross(offset, a.delta) !== 0n) return [];

  const axis = a.delta.x === 0n ? 'y' : 'x';
  const direction = a.delta[axis] > 0n ? 1n : -1n;
  const length = a.delta[axis] * direction;
  const start = (b.start[axis] - a.start[axis]) * direction;
  const step = b.delta[axis] * direction;
  const end = start + step;
  const lo = (start < end ? start : end) > 0n ? (start < end ? start : end) : 0n;
  const high = (start > end ? start : end) < length ? (start > end ? start : end) : length;
  if (lo > high) return [];
  const bNumerator = x => (x - start) * (step < 0n ? -1n : 1n);
  const bDenominator = step < 0n ? -step : step;
  if (lo === high) {
    const t = lo;
    const u = bNumerator(t);
    return [makePointEvent(a, b, t, length, u, bDenominator)];
  }
  const loU = bNumerator(lo);
  const hiU = bNumerator(high);
  return [{
    kind: 'collinear-run',
    a: [at(a, lo, length), at(a, high, length)],
    b: [at(b, loU, bDenominator), at(b, hiU, bDenominator)],
  }];
}

function positionString(position) {
  return `${position.n}/${position.d}`;
}

function publicEvent(event, neighborId) {
  return {
    neighborId,
    kind: event.kind,
    changedAt: Array.isArray(event.a) ? event.a.map(positionString) : positionString(event.a),
    neighborAt: Array.isArray(event.b) ? event.b.map(positionString) : positionString(event.b),
  };
}

function scan(changed, neighbors) {
  const events = [];
  for (const neighbor of neighbors) {
    const unique = new Map();
    for (const a of changed.segments) {
      for (const b of neighbor.path.segments) {
        for (const event of intersect(a, b)) {
          const aKey = Array.isArray(event.a) ? event.a.map(key).join(':') : key(event.a);
          const bKey = Array.isArray(event.b) ? event.b.map(key).join(':') : key(event.b);
          const identity = `${event.kind}|${aKey}|${bKey}`;
          if (!unique.has(identity)) unique.set(identity, event);
        }
      }
    }
    const ordered = [...unique.values()].sort((left, right) => {
      const leftAt = Array.isArray(left.a) ? left.a[0] : left.a;
      const rightAt = Array.isArray(right.a) ? right.a[0] : right.a;
      return compare(leftAt, rightAt) || left.kind.localeCompare(right.kind);
    });
    events.push(...ordered.map(event => publicEvent(event, neighbor.id)));
  }
  events.sort((left, right) => {
    const byPath = (a, b) => {
      const [an, ad] = a.split('/').map(BigInt);
      const [bn, bd] = b.split('/').map(BigInt);
      const delta = an * bd - bn * ad;
      return delta < 0n ? -1 : delta > 0n ? 1 : 0;
    };
    return byPath(Array.isArray(left.changedAt) ? left.changedAt[0] : left.changedAt,
      Array.isArray(right.changedAt) ? right.changedAt[0] : right.changedAt) ||
      left.neighborId.localeCompare(right.neighborId);
  });
  return events;
}

function crossings(events) {
  return events.filter(event => event.kind === 'crossing');
}

function counts(events) {
  const result = new Map();
  for (const event of crossings(events)) result.set(event.neighborId, (result.get(event.neighborId) ?? 0) + 1);
  return result;
}

function sequence(events) {
  return crossings(events).map(event => event.neighborId);
}

function compareEvents(before, after) {
  const beforeCounts = counts(before);
  const afterCounts = counts(after);
  const lost = [];
  const introduced = [];
  for (const id of new Set([...beforeCounts.keys(), ...afterCounts.keys()])) {
    const oldCount = beforeCounts.get(id) ?? 0;
    const newCount = afterCounts.get(id) ?? 0;
    for (let i = newCount; i < oldCount; i++) lost.push({ neighborId: id, occurrence: i + 1 });
    for (let i = oldCount; i < newCount; i++) introduced.push({ neighborId: id, occurrence: i + 1 });
  }
  const oldOrder = sequence(before);
  const newOrder = sequence(after);
  const reordered = oldOrder.length === newOrder.length &&
    oldOrder.some((id, index) => id !== newOrder[index]);
  const ancillaryChanged = JSON.stringify(before.filter(e => e.kind !== 'crossing')) !==
    JSON.stringify(after.filter(e => e.kind !== 'crossing'));
  return { lost, introduced, reordered, beforeOrder: oldOrder, afterOrder: newOrder, ancillaryChanged };
}

/** Compare the crossing topology of a preview against unchanged neighbouring strokes. */
export function compareStrokeCrossings(original, preview, neighbors, options) {
  const indeterminate = reason => ({ status: 'indeterminate', reason });
  const budget = options?.maxComparisons;
  if (!Number.isSafeInteger(budget) || budget < 0) return indeterminate('invalid-budget');
  const a = normalise(original);
  const b = normalise(preview);
  if (!a || !b || !Array.isArray(neighbors) || neighbors.length > MAX_NEIGHBORS) {
    return indeterminate('invalid-geometry');
  }
  const seen = new Set();
  const normalizedNeighbors = [];
  for (const neighbor of neighbors) {
    if (!neighbor || typeof neighbor.id !== 'string' || !neighbor.id || seen.has(neighbor.id)) {
      return indeterminate('invalid-neighbor');
    }
    const path = normalise(neighbor.points);
    if (!path) return indeterminate('invalid-geometry');
    seen.add(neighbor.id);
    normalizedNeighbors.push({ id: neighbor.id, path });
  }
  normalizedNeighbors.sort((x, y) => x.id.localeCompare(y.id));
  const originalPairs = a.segments.length * normalizedNeighbors.reduce((sum, n) => sum + n.path.segments.length, 0);
  const previewPairs = b.segments.length * normalizedNeighbors.reduce((sum, n) => sum + n.path.segments.length, 0);
  const comparisons = originalPairs + previewPairs;
  if (comparisons > Math.min(budget, MAX_PAIRS)) return indeterminate('comparison-limit');
  const before = scan(a, normalizedNeighbors);
  const after = scan(b, normalizedNeighbors);
  const changes = compareEvents(before, after);
  const changed = changes.lost.length > 0 || changes.introduced.length > 0 || changes.reordered ||
    changes.ancillaryChanged;
  return {
    status: changed ? 'changed' : 'same',
    comparisons,
    original: before,
    preview: after,
    ...changes,
  };
}
