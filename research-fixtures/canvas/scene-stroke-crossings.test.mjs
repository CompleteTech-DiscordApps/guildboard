import assert from 'node:assert/strict';
import test from 'node:test';
import { compareStrokeCrossings } from './scene-stroke-crossings.mjs';

const stroke = (...pairs) => pairs.map(([x, y]) => ({ x, y }));
const run = (before, after = before, neighbors = [], maxComparisons = 100) =>
  compareStrokeCrossings(before, after, neighbors, { maxComparisons });

test('reports ordered crossings with two unchanged neighbours', () => {
  const before = stroke([0, -3], [10, 3]);
  const after = stroke([0, 3], [10, 3], [10, -3], [0, 3]);
  const neighbors = [
    { id: 'A', points: stroke([2, -2], [2, 2]) },
    { id: 'B', points: stroke([8, 1], [8, 4]) },
  ];
  const result = run(before, after, neighbors);
  assert.equal(result.status, 'changed');
  assert.deepEqual(result.beforeOrder, ['A', 'B']);
  assert.deepEqual(result.afterOrder, ['B', 'A']);
  assert.equal(result.reordered, true);
  assert.deepEqual(result.lost, []);
  assert.deepEqual(result.introduced, []);
  assert.deepEqual(run(before, before, neighbors.slice().reverse()).original, result.original);
});

test('finds two separate crossings through one neighbour and reports their loss', () => {
  const twice = stroke([-2, -2], [2, 2], [4, 2], [2, -2]);
  const simple = stroke([-2, 2], [4, 2]);
  const neighbor = [{ id: 'rail', points: stroke([-3, 0], [5, 0]) }];
  const result = run(twice, simple, neighbor);
  assert.equal(result.original.filter(event => event.kind === 'crossing').length, 2);
  assert.deepEqual(result.lost, [
    { neighborId: 'rail', occurrence: 1 },
    { neighborId: 'rail', occurrence: 2 },
  ]);
  assert.deepEqual(result.introduced, []);
});

test('parallel near misses do not become crossings', () => {
  const line = stroke([0, 0], [4, 0]);
  const near = [{ id: 'near', points: stroke([0, 1e-15], [4, 1e-15]) }];
  const result = run(line, line, near);
  assert.equal(result.status, 'same');
  assert.deepEqual(result.original, []);
  assert.deepEqual(result.lost, []);
  assert.deepEqual(result.introduced, []);
});

test('distinguishes endpoint touches, shared vertices, and collinear runs', () => {
  const endpoint = run(stroke([0, 0], [2, 0]), stroke([0, 0], [2, 0]), [
    { id: 'endpoint', points: stroke([2, 0], [2, 2]) },
  ]);
  assert.deepEqual(endpoint.original.map(event => event.kind), ['shared-vertex']);
  const touch = run(stroke([0, 0], [2, 0]), stroke([0, 0], [2, 0]), [
    { id: 'touch', points: stroke([1, 0], [1, 1]) },
  ]);
  assert.deepEqual(touch.original.map(event => event.kind), ['endpoint-touch']);
  const overlap = run(stroke([0, 0], [4, 0]), stroke([0, 0], [4, 0]), [
    { id: 'overlap', points: stroke([2, 0], [6, 0]) },
  ]);
  assert.deepEqual(overlap.original.map(event => event.kind), ['collinear-run']);
});

test('reversing both input paths preserves the comparison outcome', () => {
  const before = stroke([-2, -2], [2, 2], [4, 2], [2, -2]);
  const after = stroke([-2, 2], [4, 2]);
  const neighbor = [{ id: 'rail', points: stroke([-3, 0], [5, 0]) }];
  const forward = run(before, after, neighbor);
  const reversed = run(before.toReversed(), after.toReversed(), neighbor.map(n => ({
    ...n, points: n.points.toReversed(),
  })));
  assert.equal(reversed.status, forward.status);
  assert.equal(reversed.lost.length, forward.lost.length);
  assert.equal(reversed.introduced.length, forward.introduced.length);
});

test('straight subdivision does not change crossing evidence', () => {
  const line = stroke([0, 0], [4, 0]);
  const sampled = stroke([0, 0], [1, 0], [2, 0], [4, 0]);
  const neighbor = [{ id: 'vertical', points: stroke([2, -2], [2, 2]) }];
  const plain = run(line, line, neighbor);
  const split = run(sampled, sampled, neighbor);
  assert.deepEqual(split.original, plain.original);
  assert.deepEqual(split.preview, plain.preview);
});

test('checks the full comparison cost before scanning and returns no partial evidence', () => {
  const result = run(stroke([0, 0], [4, 0]), stroke([0, 0], [4, 0]), [
    { id: 'one', points: stroke([2, -2], [2, 2]) },
  ], 1);
  assert.deepEqual(result, { status: 'indeterminate', reason: 'comparison-limit' });
  assert.deepEqual(run(stroke([0, 0], [4, 0]), stroke([0, 0], [4, 0]), [], 0), {
    status: 'same', comparisons: 0, original: [], preview: [], lost: [], introduced: [],
    reordered: false, beforeOrder: [], afterOrder: [], ancillaryChanged: false,
  });
});

test('invalid geometry, duplicate neighbour IDs, and invalid budgets fail closed', () => {
  assert.deepEqual(run(stroke([0, 0], [4, 0]), stroke([0, 0], [4, 0]), [
    { id: 'bad', points: stroke([0, 0], [Infinity, 0]) },
  ]), { status: 'indeterminate', reason: 'invalid-geometry' });
  assert.deepEqual(run(stroke([0, 0], [4, 0]), stroke([0, 0], [4, 0]), [
    { id: 'same', points: stroke([0, 0], [1, 1]) },
    { id: 'same', points: stroke([0, 0], [1, -1]) },
  ]), { status: 'indeterminate', reason: 'invalid-neighbor' });
  assert.deepEqual(compareStrokeCrossings(stroke([0, 0], [1, 1]), stroke([0, 0], [1, 1]), [], {}), {
    status: 'indeterminate', reason: 'invalid-budget',
  });
});
