import assert from 'node:assert/strict';
import test from 'node:test';
import { measureFreehandDistanceError } from './scene-freehand-distance-error.mjs';

const stroke = (...pairs) => pairs.map(([x, y]) => ({ x, y }));
const measure = (original, candidate, maxSpacing, maxComparisons = 1024) =>
  measureFreehandDistanceError(original, candidate, { maxSpacing, maxComparisons });
const line = stroke([0, 0], [10, 0]);
const corner = stroke([0, 0], [3, 4], [6, 0]);
const chord = stroke([0, 0], [6, 0]);
const loop = stroke([0, 0], [8, 0], [8, 8], [0, 8], [0, 0]);
const repeated = [...loop, loop[1], loop[2]];
const shortcut = [...loop, loop[2]];

test('straight resampling measures the segments and reports the actual largest gaps', () => {
  const resampled = stroke([0, 0], [3, 0], [10, 0]);
  const result = measure(line, resampled, 4, 12);
  assert.equal(result.status, 'complete');
  assert.equal(result.requestedSpacing, 4);
  assert.equal(result.comparisons, 12);
  assert.equal(result.originalToCandidate.samples, 4);
  assert.equal(result.candidateToOriginal.samples, 4);
  assert.equal(result.originalToCandidate.actualSpacing, 10 / 3);
  assert.equal(result.candidateToOriginal.actualSpacing, 3.5);
  for (const direction of [result.originalToCandidate, result.candidateToOriginal]) {
    assert.equal(direction.sampledMax, 0);
    assert.deepEqual(direction.unresolvedIntervals, []);
  }
  assert.equal(result.sampledMax, 0);
  assert.equal(result.continuousUpperBound, 1.75);
  assert.deepEqual(result.endpointDisplacement, { start: 0, end: 0 });
});

test('removing a corner exposes the tip and the perpendicular distance back from the chord', () => {
  const result = measure(corner, chord, 3);
  assert.equal(result.originalToCandidate.sampledMax, 4);
  assert.equal(result.candidateToOriginal.sampledMax, 2.4);
  assert.equal(result.sampledMax, 4);
  assert.equal(result.continuousUpperBound, 5.25);
  assert.deepEqual(result.endpointDisplacement, { start: 0, end: 0 });
  const swapped = measure(chord, corner, 3);
  assert.deepEqual(swapped.originalToCandidate, result.candidateToOriginal);
  assert.deepEqual(swapped.candidateToOriginal, result.originalToCandidate);
});

test('only an interior sample on the shortcut reveals the empty center of a loop', () => {
  // Both paths cover the whole square. Only the second pass loses a corner.
  const coarse = measure(repeated, shortcut, 12);
  assert.equal(coarse.status, 'complete');
  assert.equal(coarse.sampledMax, 0);
  assert.ok(coarse.candidateToOriginal.continuousUpperBound >= 4);
  const result = measure(repeated, shortcut, 6);
  assert.equal(result.originalToCandidate.sampledMax, 0);
  assert.equal(result.candidateToOriginal.sampledMax, 4);
  assert.equal(result.sampledMax, 4);
  assert.deepEqual(result.endpointDisplacement, { start: 0, end: 0 });
});

test('reversing traversal preserves the point set but displaces both corresponding ends', () => {
  const path = stroke([0, 0], [0, 3], [4, 3]);
  const reversed = measure(path, path.toReversed(), 0.75);
  assert.equal(reversed.sampledMax, 0);
  assert.deepEqual(reversed.endpointDisplacement, { start: 5, end: 5 });
  const extended = measure(line, stroke([-2, 0], [13, 0]), 1);
  assert.deepEqual(extended.endpointDisplacement, { start: 2, end: 3 });
  assert.equal(extended.originalToCandidate.sampledMax, 0);
  assert.equal(extended.candidateToOriginal.sampledMax, 3);
});

test('coincident vertices, single points and a collapsed target need no invented segments', () => {
  const dot = stroke([3, 4]);
  const duplicates = [dot[0], dot[0], dot[0]];
  const point = measure(dot, duplicates, 1, 2);
  assert.equal(point.status, 'complete');
  assert.equal(point.continuousUpperBound, 0);
  assert.equal(point.originalToCandidate.actualSpacing, 0);
  assert.equal(point.candidateToOriginal.samples, 1);
  const fromLine = measure([line[0], ...line, line[1]], duplicates, 2);
  assert.deepEqual(fromLine, measure(line, dot, 2));
  assert.equal(fromLine.originalToCandidate.sampledMax, Math.sqrt(65));
  assert.equal(fromLine.candidateToOriginal.sampledMax, 4);
  assert.deepEqual(fromLine.endpointDisplacement, { start: 5, end: Math.sqrt(65) });
});

test('uniform scaling of geometry and spacing scales the evidence without changing work', () => {
  const shifted = stroke([0, 1], [6, 1]);
  const base = measure(corner, shifted, 3);
  for (const factor of [1 / 8, 16]) {
    const scale = path => path.map(({ x, y }) => ({ x: x * factor, y: y * factor }));
    const scaled = measure(scale(corner), scale(shifted), 3 * factor);
    assert.equal(scaled.comparisons, base.comparisons);
    assert.equal(scaled.endpointDisplacement.start, factor);
    assert.equal(scaled.endpointDisplacement.end, factor);
    for (const direction of ['originalToCandidate', 'candidateToOriginal']) {
      for (const field of ['sampledMax', 'actualSpacing', 'continuousUpperBound']) {
        assert.equal(scaled[direction][field], base[direction][field] * factor);
      }
    }
  }
});

test('rounding cannot hide a gap above the request or turn a rounded sample into a guarantee', () => {
  const origin = stroke([0, 0]);
  const end = stroke([1, 2 ** -128]);
  // The exact length exceeds one even though its nearest double equals one.
  const dots = measure(origin, end, 1, 2);
  assert.equal(dots.sampledMax, 1);
  assert.ok(dots.continuousUpperBound > 1);
  const segment = [...origin, ...end];
  const split = measure(segment, segment, 1, 6);
  assert.equal(split.status, 'complete');
  assert.equal(split.originalToCandidate.samples, 3);
  assert.equal(split.candidateToOriginal.samples, 3);
  assert.ok(split.continuousUpperBound > 0.25);
  const unsplit = measure(segment, segment, 1, 4);
  assert.equal(unsplit.status, 'incomplete');
  assert.equal(unsplit.continuousUpperBound, null);
});

test('maximal coordinates and a long diagonal retain finite point-to-segment distances', () => {
  const diagonal = stroke([-1_000_000, -1_000_000], [1_000_000, 1_000_000]);
  const opposite = stroke([-1_000_000, 1_000_000], [1_000_000, -1_000_000]);
  const result = measure(diagonal, opposite, Number.MAX_VALUE, 4);
  assert.equal(result.status, 'complete');
  assert.equal(result.sampledMax, Math.sqrt(2e12));
  assert.ok(Number.isFinite(result.continuousUpperBound));
  assert.ok(result.continuousUpperBound >= result.sampledMax);
});

test('a shared work ceiling reports every remaining equal gap by source segment', () => {
  const path = [line[0], ...line];
  const partial = measure(line, path, 3, 9);
  assert.equal(partial.status, 'incomplete');
  assert.equal(partial.comparisons, 9);
  assert.equal(partial.sampledMax, 0);
  assert.equal(partial.continuousUpperBound, null);
  assert.equal(partial.originalToCandidate.actualSpacing, 2.5);
  assert.deepEqual(partial.originalToCandidate.unresolvedIntervals, []);
  assert.equal(partial.candidateToOriginal.actualSpacing, 10 / 3);
  assert.equal(partial.candidateToOriginal.continuousUpperBound, null);
  assert.deepEqual(partial.candidateToOriginal.unresolvedIntervals, [
    { segmentIndex: 1, length: 10, subdivisions: 3 },
  ]);
  const exact = measure(line, path, 3, 10);
  assert.equal(exact.status, 'complete');
  assert.equal(exact.comparisons, 10);
  assert.equal(exact.continuousUpperBound, 1.25);
});

test('insufficient vertex coverage never yields a zero error or a partially scanned target', () => {
  // Three vertices against one segment and two vertices against two segments cost seven.
  for (const budget of [0, 6]) {
    const result = measure(corner, chord, 6, budget);
    assert.equal(result.status, 'incomplete');
    assert.equal(result.comparisons, 0);
    assert.equal(result.sampledMax, null);
    assert.equal(result.continuousUpperBound, null);
    assert.deepEqual(result.originalToCandidate.unresolvedIntervals, [
      { segmentIndex: 0, length: 5, subdivisions: 0 },
      { segmentIndex: 1, length: 5, subdivisions: 0 },
    ]);
    assert.equal(result.candidateToOriginal.actualSpacing, null);
    assert.equal(result.candidateToOriginal.samples, 0);
  }
  assert.equal(measure(corner, chord, 6, 7).status, 'complete');
  assert.deepEqual(measure(line, line.toReversed(), 1, 0).endpointDisplacement, { start: 10, end: 10 });
});

test('tiny spacing and excessive requests are bounded without allocating the requested grid', () => {
  const result = measure(corner, chord, Number.MIN_VALUE, 7);
  assert.equal(result.status, 'incomplete');
  assert.equal(result.comparisons, 7);
  assert.equal(result.originalToCandidate.unresolvedIntervals.length, 2);
  assert.equal(result.candidateToOriginal.unresolvedIntervals.length, 1);
  assert.equal(result.continuousUpperBound, null);
  const dense = Array.from({ length: 2048 }, (_, x) => ({ x, y: x % 2 }));
  const capped = measure(dense, dense, 10, Number.MAX_SAFE_INTEGER);
  assert.equal(capped.comparisonLimit, 65_536);
  assert.equal(capped.status, 'incomplete');
  assert.equal(capped.comparisons, 0);
});

test('both polylines distinguish non-array inputs from invalid vertex counts', () => {
  const typeError = { name: 'TypeError', message: 'polyline must be an array' };
  for (const invalid of [null, { x: 0, y: 0 }, { 0: line[0], length: 1 }]) {
    assert.throws(() => measure(invalid, line, 2), typeError);
    assert.throws(() => measure(line, invalid, 2), typeError);
  }
  const countError = { name: 'RangeError', message: 'polyline must have between 1 and 2048 vertices' };
  for (const invalid of [[], Array(2049).fill(line[0])]) {
    assert.throws(() => measure(invalid, line, 2), countError);
    assert.throws(() => measure(line, invalid, 2), countError);
  }
});

test('invalid geometry or controls fail before measuring and inputs remain unchanged', () => {
  const original = structuredClone(corner);
  const candidate = structuredClone(chord);
  for (const invalid of [Array(2), [null], [Object.assign([], line[0])],
    [{ x: Number.MIN_VALUE, y: 0 }], [{ x: '0', y: 1 }], [{ x: 1, y: NaN }],
    [{ x: Infinity, y: 1 }], [{ x: 1_000_001, y: 1 }]]) {
    assert.throws(() => measure(original, invalid, 2), /polyline|coordinate/);
    assert.throws(() => measure(invalid, candidate, 2), /polyline|coordinate/);
  }
  for (const bad of [0, -1, '2', undefined, NaN, Infinity]) {
    assert.throws(() => measure(original, candidate, bad), /maxSpacing/);
  }
  for (const bad of [-1, 0.1, '4', null, 2 ** 53, Infinity]) {
    assert.throws(() => measure(original, candidate, 2, bad), /maxComparisons/);
  }
  assert.throws(() => measureFreehandDistanceError(original, candidate, { maxSpacing: 1 }), /maxComparisons/);
  measure(original, candidate, 2);
  assert.deepEqual(original, corner);
  assert.deepEqual(candidate, chord);
});
