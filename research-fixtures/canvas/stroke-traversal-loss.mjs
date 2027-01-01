// Use the same synthetic input grid and work caps as scene-freehand-distance-error.
const MAX_SAMPLES = 2048;
const MAX_COMPARISONS = 65_536;
const SCALE = 2 ** 128;

function sampleCount(samples) {
  if (!Array.isArray(samples)) throw new TypeError('samples must be an array');
  const count = samples.length;
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_SAMPLES) {
    throw new RangeError(`expected between 1 and ${MAX_SAMPLES} samples`);
  }
  return count;
}

function coordinate(value) {
  if (!Number.isFinite(value) || Math.abs(value) > 1_000_000 || !Number.isInteger(value * SCALE)) {
    throw new RangeError('coordinate must be bounded and exactly representable in units of 2^-128');
  }
  return BigInt(value * SCALE);
}

function sample(point) {
  if (!point || typeof point !== 'object' || Array.isArray(point)) {
    throw new TypeError('expected a sample with x and y coordinates');
  }
  return { x: coordinate(point.x), y: coordinate(point.y) };
}

// Missing neighbors are outside the grid. Keep the first on equal costs.
function better(first, second) {
  if (!first) return second;
  if (!second) return first;
  return first.squared <= second.squared ? first : second;
}

/**
 * Discrete Fréchet distance in scene units for the supplied {x, y} samples
 * only. Match first to first and last to last. Each step advances one or both
 * indices by one. No interpolation, simplification or acceptance threshold.
 *
 * Each trace has 1–2048 samples with coordinate magnitudes up to 1,000,000
 * on a 2^-128 grid. Each pair costs one comparison, including repeats. If the
 * product exceeds options.maxComparisons or 65,536, return an incomplete
 * result before reading coordinates. Compare squared distances exactly and
 * round only when converting the winning distance back to scene units.
 *
 * The shorter trace supplies columns (candidate on equal lengths). Break
 * predecessor ties in diagonal, above, left order. Report the first maximum
 * on that optimal walk using zero-based indices into the original inputs.
 */
export function measureStrokeTraversalLoss(original, candidate, options) {
  const budget = options?.maxComparisons;
  if (!Number.isSafeInteger(budget) || budget < 0) {
    throw new RangeError('maxComparisons must be a nonnegative safe integer');
  }
  const m = sampleCount(original);
  const n = sampleCount(candidate);
  const comparisonLimit = Math.min(budget, MAX_COMPARISONS);
  const requiredComparisons = m * n;
  if (requiredComparisons > comparisonLimit) {
    return {
      status: 'incomplete', reason: 'comparison-limit', comparisonLimit,
      comparisons: 0, requiredComparisons, distance: null, worstPair: null,
    };
  }

  const transposed = m < n;
  const rows = transposed ? candidate : original;
  const columns = transposed ? original : candidate;
  const height = Math.max(m, n);
  const width = Math.min(m, n);
  const points = Array.from({ length: width }, (_, j) => sample(columns[j]));
  let previous = new Array(width + 1).fill(null);
  let current = new Array(width + 1).fill(null);

  // Each cell holds only the worst pair on its best walk. Extending the
  // cheapest prefix costs max(prefix cost, pair distance). Slot zero stays
  // empty so only (0, 0) can start a walk. No predecessor chain is retained.
  for (let i = 0; i < height; i++) {
    const point = sample(rows[i]);
    for (let j = 0; j < width; j++) {
      const prefix = better(better(previous[j], previous[j + 1]), current[j]);
      const dx = point.x - points[j].x;
      const dy = point.y - points[j].y;
      const squared = dx * dx + dy * dy;
      current[j + 1] = prefix && prefix.squared >= squared ? prefix : { squared, i, j };
    }
    [previous, current] = [current, previous];
  }

  const { squared, i, j } = previous[width];
  return {
    status: 'complete', comparisonLimit, comparisons: requiredComparisons,
    distance: Math.sqrt(Number(squared)) / SCALE,
    worstPair: { originalIndex: transposed ? j : i, candidateIndex: transposed ? i : j },
  };
}
