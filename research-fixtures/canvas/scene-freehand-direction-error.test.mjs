import assert from 'node:assert/strict';
import test from 'node:test';
import {measureFreehandDirectionError} from './scene-freehand-direction-error.mjs';

const stroke = (...pairs) => pairs.map(([x, y]) => ({x, y}));
const rightAngle = stroke([0, 0], [1, 0], [1, 1]);

const measure = (original, retained) => measureFreehandDirectionError(original, retained);

test('angular error takes the short path across both reversal boundaries', () => {
  const path = stroke([-1, 0.01], [-1, -0.01], [0, 0], [-1, 0]);
  for (const sign of [1, -1]) {
    const corner = measure(path.map(({x, y}) => ({x, y: sign * y})), [0, 2, 3]).retainedCorners[0];
    assert.ok(Math.abs(corner.signedError - sign * 2 * Math.atan(0.01)) < 1e-12);
  }
});

test('retained indices remain retained when a subsequence collapses a return', () => {
  const path = stroke([0, 0], [1, 0], [1, 1], [0, 0], [1, 0.9]);
  const result = measure(path, [0, 3, 4]);
  assert.equal(result.largestOmittedTurn.sourceIndex, 2);
  const duplicates = stroke([0, 0], [1, 0], [1, 0], [1, 1]);
  assert.equal(measure(duplicates, [0, 2, 3]).largestOmittedTurn, null);
});

test('retained right-angle corners compare equal and straight sections stay defined', () => {
  const result = measure(rightAngle, [0, 1, 2]);
  assert.equal(result.status, 'defined');
  assert.deepEqual(result.retainedCorners, [{
    sourceIndex: 1, originalAngle: Math.PI / 2, reducedAngle: Math.PI / 2, signedError: 0,
  }]);
  assert.equal(result.largestOmittedTurn, null);
  const straight = measure(stroke([0, 0], [1, 0], [2, 0]), [0, 1, 2]);
  assert.equal(straight.status, 'defined');
  assert.equal(straight.retainedCorners[0].originalAngle, 0);
  assert.equal(straight.retainedCorners[0].reducedAngle, 0);
});

test('an omitted hairpin is reported at its original source index', () => {
  const path = stroke([0, 0], [2, 0], [1, 0], [3, 0]);
  const result = measure(path, [0, 1, 3]);
  assert.equal(result.largestOmittedTurn.sourceIndex, 2);
  assert.equal(result.largestOmittedTurn.magnitude, Math.PI);
  assert.equal(result.largestOmittedTurn.signedAngle, Math.PI);
  assert.equal(result.retainedCorners[0].originalAngle, Math.PI);
  assert.equal(result.retainedCorners[0].reducedAngle, 0);
});

test('shallow zigzags retain signed local turns and identify the largest omission', () => {
  const path = stroke([0, 0], [1, 0.1], [2, 0], [3, 0.5], [4, 0]);
  const result = measure(path, [0, 1, 3, 4]);
  assert.equal(result.retainedCorners.length, 2);
  assert.ok(result.retainedCorners[0].originalAngle < 0);
  assert.ok(result.retainedCorners[0].signedError > 0);
  assert.equal(result.largestOmittedTurn.sourceIndex, 2);
  assert.ok(result.largestOmittedTurn.signedAngle > 0);
});

test('coincident runs collapse consistently, including retained duplicate indices', () => {
  const path = stroke([0, 0], [0, 0], [1, 0], [1, 0], [1, 1], [1, 1]);
  const result = measure(path, [0, 1, 2, 3, 4, 5]);
  assert.equal(result.distinctOriginalPoints, 3);
  assert.equal(result.distinctRetainedPoints, 3);
  assert.deepEqual(result.retainedCorners, [{
    sourceIndex: 2, originalAngle: Math.PI / 2, reducedAngle: Math.PI / 2, signedError: 0,
  }]);
  assert.equal(result.largestOmittedTurn, null);
});

test('mirroring reverses turn signs without changing magnitudes', () => {
  const original = stroke([0, 0], [1, 0], [1, 1], [2, 1]);
  const mirrored = original.map(({x, y}) => ({x: -x, y}));
  const a = measure(original, [0, 2, 3]);
  const b = measure(mirrored, [0, 2, 3]);
  assert.equal(a.retainedCorners[0].originalAngle, -Math.PI / 2);
  assert.equal(b.retainedCorners[0].originalAngle, Math.PI / 2);
  assert.equal(a.largestOmittedTurn.magnitude, b.largestOmittedTurn.magnitude);
  assert.equal(a.largestOmittedTurn.signedAngle, -b.largestOmittedTurn.signedAngle);
});

test('an unchanged stroke has no omitted turns and degenerate directions are explicit', () => {
  const result = measure(rightAngle, [0, 1, 2]);
  assert.equal(result.largestOmittedTurn, null);
  assert.equal(measure(stroke([2, 3]), [0]).status, 'undefined-direction');
  assert.equal(measure(stroke([0, 0], [1, 0]), [0, 1]).status, 'undefined-direction');
});

test('invalid index order and malformed or excessive inputs are rejected', () => {
  for (const indices of [null, [1, 1], [2, 1], [-1], [3], [0.5], [Number.MAX_SAFE_INTEGER]]) {
    assert.throws(() => measure(rightAngle, indices), /retainedIndices/);
  }
  for (const points of [null, [], Array(4097).fill({x: 0, y: 0}),
    [{x: Infinity, y: 0}], [{x: 0, y: Number.NaN}], [{x: 1e151, y: 0}], [null]]) {
    assert.throws(() => measure(points, [0]), /original/);
  }
  assert.throws(() => measure(rightAngle, {}), /retainedIndices/);
});

test('opposite extreme coordinates remain finite and input arrays are untouched', () => {
  const extreme = stroke([-1e150, -1e150], [1e150, -1e150], [1e150, 1e150]);
  const before = structuredClone(extreme);
  const result = measure(extreme, [0, 1, 2]);
  assert.equal(result.retainedCorners[0].reducedAngle, Math.PI / 2);
  assert.ok(Number.isFinite(result.retainedCorners[0].signedError));
  assert.deepEqual(extreme, before);
});
