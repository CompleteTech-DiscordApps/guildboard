const DEFAULT_MAX_COMPARISONS = 100_000;

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const validBounds = (bounds) => isRecord(bounds) &&
  [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) &&
  bounds.width >= 0 && bounds.height >= 0 &&
  Number.isFinite(bounds.x + bounds.width) && Number.isFinite(bounds.y + bounds.height);

function overlaps(a, b) {
  // Half-open screen bounds: edge contact has no shared area.
  if (a.width === 0 || a.height === 0 || b.width === 0 || b.height === 0) return false;
  return a.x < b.x + b.width && b.x < a.x + a.width &&
    a.y < b.y + b.height && b.y < a.y + a.height;
}

/**
 * Compare expected front-to-back paint order with recorded render passes.
 * `expected` is an ordered array of {id, bounds}; `passes` is an array of
 * batches, each an ordered array of identifiers. Bounds are conservative
 * screen-space rectangles. This reports observations only; it does not
 * change scene data or assert pixel fidelity.
 */
export function observePaintOrder({ expected, passes, maxComparisons = DEFAULT_MAX_COMPARISONS } = {}) {
  if (!Array.isArray(expected)) throw new TypeError('expected must be an ordered array');
  if (!Array.isArray(passes) || passes.some((pass) => !Array.isArray(pass))) {
    throw new TypeError('passes must be an array of ordered batches');
  }
  if (!Number.isSafeInteger(maxComparisons) || maxComparisons < 0) {
    throw new RangeError('maxComparisons must be a nonnegative safe integer');
  }

  const ids = new Set();
  for (const item of expected) {
    if (!isRecord(item) || typeof item.id !== 'string' || item.id.length === 0) {
      throw new TypeError('each expected element must have a nonempty string id');
    }
    if (ids.has(item.id)) throw new TypeError(`duplicate expected id: ${item.id}`);
    if (!validBounds(item.bounds)) throw new TypeError(`invalid bounds for expected id: ${item.id}`);
    ids.add(item.id);
  }

  const positions = new Map();
  let ordinal = 0;
  for (let batch = 0; batch < passes.length; batch += 1) {
    for (let offset = 0; offset < passes[batch].length; offset += 1) {
      const id = passes[batch][offset];
      if (typeof id !== 'string' || id.length === 0) throw new TypeError('drawn ids must be nonempty strings');
      const found = positions.get(id) ?? [];
      found.push({ batch, offset, ordinal });
      positions.set(id, found);
      ordinal += 1;
    }
  }

  const omitted = expected.filter(({ id }) => !positions.has(id)).map(({ id }) => id);
  const repeated = [...positions].filter(([, occurrences]) => occurrences.length > 1)
    .map(([id, occurrences]) => ({ id, count: occurrences.length }));
  const unexpected = [...positions.keys()].filter((id) => !ids.has(id));
  const orderInversions = [];
  let comparisons = 0;
  let inconclusive = false;
  for (let i = 0; i < expected.length && !inconclusive; i += 1) {
    const first = expected[i];
    for (let j = i + 1; j < expected.length; j += 1) {
      const second = expected[j];
      if (comparisons >= maxComparisons) {
        inconclusive = true;
        break;
      }
      comparisons += 1;
      if (!overlaps(first.bounds, second.bounds)) continue;
      const firstDraw = positions.get(first.id)?.[0];
      const secondDraw = positions.get(second.id)?.[0];
      if (firstDraw && secondDraw && firstDraw.ordinal > secondDraw.ordinal) {
        orderInversions.push({ before: first.id, after: second.id });
      }
    }
  }

  return {
    omitted,
    repeated,
    unexpected,
    orderInversions,
    comparisons,
    inconclusive,
    complete: !inconclusive,
  };
}
