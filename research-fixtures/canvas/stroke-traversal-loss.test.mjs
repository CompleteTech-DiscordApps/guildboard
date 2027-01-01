import assert from 'node:assert/strict';
import test from 'node:test';
import { measureFreehandDistanceError } from './scene-freehand-distance-error.mjs';
import { measureStrokeTraversalLoss } from './stroke-traversal-loss.mjs';

const stroke = (...pairs) => pairs.map(([x, y]) => ({ x, y }));
const line = (...xs) => xs.map(x => ({ x, y: 0 }));
const measure = (original, candidate, maxComparisons = 1024) =>
  measureStrokeTraversalLoss(original, candidate, { maxComparisons });

test('a reversed trace pairs both ends and retains the first tied maximum', () => {
  const path = stroke([0, 0], [0, 3], [4, 3]);
  assert.deepEqual(measure(path, path.toReversed()), {
    status: 'complete', comparisonLimit: 1024, comparisons: 9, distance: 5,
    worstPair: { originalIndex: 0, candidateIndex: 0 },
  });
  // The extra return cannot be skipped at either end.
  const pathWithReturn = line(0, 10, 1);
  const end = measure(pathWithReturn, line(0, 10));
  assert.equal(end.distance, 9);
  assert.deepEqual(end.worstPair, { originalIndex: 2, candidateIndex: 1 });
  assert.equal(measure(pathWithReturn.toReversed(), line(10, 0)).distance, 9);
});

test('swapping the lobes of a self-crossing stroke changes traversal despite identical coverage', () => {
  const center = { x: 0, y: 0 };
  const left = stroke([-3, 4], [-3, -4], [0, 0]);
  const right = stroke([3, 4], [3, -4], [0, 0]);
  const original = [center, ...left, ...right];
  const swapped = [center, ...right, ...left];
  const nearest = measureFreehandDistanceError(original, swapped, { maxSpacing: 2, maxComparisons: 1024 });
  assert.equal(nearest.status, 'complete');
  assert.equal(nearest.sampledMax, 0);
  assert.deepEqual(nearest.endpointDisplacement, { start: 0, end: 0 });
  assert.equal(measure(original, original).distance, 0);
  assert.equal(measure(original, swapped).distance, 5);
});

test('backtracking cannot reuse an earlier match on a straight segment', () => {
  const thereAndBack = line(0, 10, 0, 10);
  assert.equal(measure(thereAndBack, line(0, 10)).distance, 10);
  assert.equal(measure(thereAndBack, line(0, 5, 10)).distance, 5);
});

test('only supplied samples can match, with diagonal steps preferred on ties', () => {
  const original = line(0, 5, 10);
  const candidate = line(0, 10);
  const result = measure(original, candidate);
  assert.equal(result.distance, 5);
  assert.deepEqual(result.worstPair, { originalIndex: 1, candidateIndex: 0 });
  assert.deepEqual(measure(candidate, original).worstPair, { originalIndex: 0, candidateIndex: 1 });
  assert.deepEqual(measure(original, candidate), result);
});

test('a tie between going above and left prefers above when the diagonal costs more', () => {
  // Matching the middle samples costs two. Either detour costs one.
  const result = measure(line(1, 0, 1), line(1, 2, 1));
  assert.equal(result.distance, 1);
  assert.deepEqual(result.worstPair, { originalIndex: 0, candidateIndex: 1 });
});

test('repeated samples allow waiting on either trace and count toward the budget', () => {
  const original = line(0, 0, 4, 4, 8);
  const candidate = line(0, 4, 8, 8);
  assert.deepEqual(measure(original, candidate, 20), {
    status: 'complete', comparisonLimit: 20, comparisons: 20, distance: 0,
    worstPair: { originalIndex: 0, candidateIndex: 0 },
  });
  for (const budget of [0, 19]) {
    assert.deepEqual(measure(original, candidate, budget), {
      status: 'incomplete', reason: 'comparison-limit', comparisonLimit: budget,
      comparisons: 0, requiredComparisons: 20, distance: null, worstPair: null,
    });
  }
});

test('a singleton must visit every sample of the opposite trace', () => {
  const point = line(0);
  const path = stroke([0, 0], [3, 4], [1, 1]);
  assert.equal(measure(point, stroke([-3, 4]), 1).distance, 5);
  assert.equal(measure(point, path).distance, 5);
  assert.deepEqual(measure(point, path).worstPair, { originalIndex: 0, candidateIndex: 1 });
  assert.deepEqual(measure(path, point).worstPair, { originalIndex: 1, candidateIndex: 0 });
});

test('a common translation preserves the result and translating one trace measures its offset', () => {
  const path = stroke([0, 0], [2, 3], [4, 0]);
  const reduced = line(0, 4);
  const translate = trace => trace.map(({ x, y }) => ({ x: x - 3, y: y + 4 }));
  const before = structuredClone([path, reduced]);
  assert.equal(measure(path, translate(path)).distance, 5);
  assert.deepEqual(measure(translate(path), translate(reduced)), measure(path, reduced));
  assert.deepEqual([path, reduced], before);
});

test('the worst pair is selected before rounding the reported distance', () => {
  const step = 2 ** -128;
  const result = measure(line(0), stroke([1, 0], [1, step]));
  assert.equal(result.distance, 1);
  assert.deepEqual(result.worstPair, { originalIndex: 0, candidateIndex: 1 });
  assert.equal(measure(line(0), line(step)).distance, step);
  const corners = measure(stroke([-1_000_000, -1_000_000]), stroke([1_000_000, 1_000_000]));
  assert.equal(corners.distance, Math.sqrt(8e12));
});

test('both the caller budget and hard ceiling apply before reading samples', () => {
  const long = Array.from({ length: 2048 }, (_, x) => ({ x, y: 0 }));
  const exact = measure(long, Array(32).fill(long[0]), Number.MAX_SAFE_INTEGER);
  assert.equal(exact.comparisons, 65_536);
  assert.equal(exact.distance, 2047);
  assert.deepEqual(exact.worstPair, { originalIndex: 2047, candidateIndex: 31 });
  const over = Array(33).fill(long[0]);
  Object.defineProperty(over, 0, { get() { assert.fail('read an over-budget sample'); } });
  assert.equal(measure(line(0), over, 32).status, 'incomplete');
  assert.deepEqual(measure(over, long, Number.MAX_SAFE_INTEGER), {
    status: 'incomplete', reason: 'comparison-limit', comparisonLimit: 65_536,
    comparisons: 0, requiredComparisons: 33 * 2048, distance: null, worstPair: null,
  });
});

test('invalid sequences, coordinates and budgets are rejected', () => {
  const point = line(0);
  for (const invalid of [undefined, null, {}, [], Array(2049).fill(point[0]), Array(1),
    [null], [Object.assign([], point[0])], [{}], [{ x: '0', y: 1 }], [{ x: 1, y: NaN }],
    line(Infinity), line(-1_000_001), line(2 ** -129)]) {
    assert.throws(() => measure(invalid, point), /sample|coordinate/);
    assert.throws(() => measure(point, invalid), /sample|coordinate/);
  }
  for (const maxComparisons of [-1, 0.5, '1', NaN, Infinity, 2 ** 53, null, undefined]) {
    assert.throws(() => measureStrokeTraversalLoss(point, point, { maxComparisons }), /maxComparisons/);
  }
  assert.throws(() => measureStrokeTraversalLoss(point, point), /maxComparisons/);
});

// Enumerate whole walks without memoization. Keep the first worst pair of
// every minimizer so the oracle need not reproduce the implementation's ties.
function exhaustive(original, candidate) {
  let minimum = Infinity;
  const witnesses = new Set();
  function visit(i, j, peak, witness) {
    const distance = Math.hypot(original[i].x - candidate[j].x, original[i].y - candidate[j].y);
    if (distance > peak) {
      peak = distance;
      witness = [i, j].join();
    }
    const moreOriginal = i + 1 < original.length;
    const moreCandidate = j + 1 < candidate.length;
    if (!moreOriginal && !moreCandidate) {
      if (peak < minimum) {
        minimum = peak;
        witnesses.clear();
      }
      if (peak === minimum) witnesses.add(witness);
      return;
    }
    if (moreOriginal) visit(i + 1, j, peak, witness);
    if (moreCandidate) visit(i, j + 1, peak, witness);
    if (moreOriginal && moreCandidate) visit(i + 1, j + 1, peak, witness);
  }
  visit(0, 0, -1, null);
  return { minimum, witnesses };
}

test('distance and worst pair agree with exhaustive monotone walks on all short trace pairs', () => {
  const points = stroke([0, 0], [3, 0], [0, 4]);
  const traces = [];
  function extend(prefix) {
    if (prefix.length) traces.push(prefix);
    if (prefix.length === 4) return;
    for (const point of points) extend([...prefix, point]);
  }
  extend([]);
  assert.equal(traces.length, 120);
  for (const original of traces) {
    for (const candidate of traces) {
      const { minimum, witnesses } = exhaustive(original, candidate);
      const { distance, worstPair } = measure(original, candidate);
      const context = JSON.stringify({ original, candidate, worstPair });
      assert.equal(distance, minimum, context);
      assert.ok(witnesses.has([worstPair.originalIndex, worstPair.candidateIndex].join()), context);
    }
  }
});
