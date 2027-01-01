import assert from 'node:assert/strict';
import test from 'node:test';
import { observePaintOrder } from './paint-order.mjs';

const box = (x, y, width, height) => ({ x, y, width, height });
const item = (id, x, y, width = 10, height = 10) => ({
  id,
  bounds: box(x, y, width, height),
});

test('overlapping translucent shapes retain their supplied stacking order', () => {
  const result = observePaintOrder({
    expected: [item('back', 0, 0), item('front', 5, 0)],
    passes: [['front', 'back']],
    maxComparisons: 10,
  });

  assert.deepEqual(result.orderInversions, [{ before: 'back', after: 'front' }]);
  assert.deepEqual(result.omitted, []);
  assert.deepEqual(result.repeated, []);
  assert.deepEqual(result.unexpected, []);
  assert.equal(result.complete, true);
  assert.equal(result.inconclusive, false);
});

test('partial-overlap chains preserve every overlapping pair across batches', () => {
  const result = observePaintOrder({
    expected: [item('a', 0, 0), item('b', 8, 0), item('c', 16, 0)],
    // A and C do not overlap, but both have an overlap constraint with B.
    passes: [['c'], ['b', 'a']],
    maxComparisons: 10,
  });

  assert.deepEqual(result.orderInversions, [
    { before: 'a', after: 'b' },
    { before: 'b', after: 'c' },
  ]);
  assert.equal(result.complete, true);
});

test('disjoint elements may exchange order, including across independent batches', () => {
  const result = observePaintOrder({
    expected: [item('left', 0, 0), item('right', 20, 0)],
    passes: [['right'], ['left']],
    maxComparisons: 10,
  });

  assert.deepEqual(result.orderInversions, []);
  assert.deepEqual(result.omitted, []);
  assert.equal(result.complete, true);
});

test('edge contact is disjoint and does not impose a paint-order constraint', () => {
  const result = observePaintOrder({
    expected: [item('first', 0, 0, 10, 10), item('touching', 10, 0, 5, 10)],
    passes: [['touching', 'first']],
    maxComparisons: 10,
  });

  assert.deepEqual(result.orderInversions, []);
  assert.equal(result.complete, true);
});

test('zero-width and zero-height bounds impose no paint-order constraints', () => {
  const result = observePaintOrder({
    expected: [
      item('zero-width', 5, 1, 0, 4),
      item('zero-height', 1, 5, 4, 0),
      item('big', 0, 0, 10, 10),
    ],
    passes: [['big', 'zero-width', 'zero-height']],
    maxComparisons: 10,
  });

  assert.deepEqual(result.orderInversions, []);
  assert.equal(result.complete, true);
});

test('missing, repeated, and unexpected draws are distinct diagnostics', () => {
  const result = observePaintOrder({
    expected: [item('one', 0, 0), item('two', 1, 0), item('three', 2, 0)],
    passes: [['two', 'one', 'two', 'ghost']],
    maxComparisons: 10,
  });

  assert.deepEqual(result.omitted, ['three']);
  assert.deepEqual(result.repeated, [{ id: 'two', count: 2 }]);
  assert.deepEqual(result.unexpected, ['ghost']);
  assert.deepEqual(result.orderInversions, [{ before: 'one', after: 'two' }]);
  assert.equal(result.complete, true);
});

test('a missing final pass is reported as omitted, without inventing an inversion', () => {
  const result = observePaintOrder({
    expected: [item('first', 0, 0), item('last', 0, 0)],
    passes: [['first']],
    maxComparisons: 10,
  });

  assert.deepEqual(result.omitted, ['last']);
  assert.deepEqual(result.orderInversions, []);
  assert.equal(result.complete, true);
});

test('exhausting the overlap-comparison budget marks the result inconclusive', () => {
  const result = observePaintOrder({
    expected: [item('a', 0, 0), item('b', 1, 0), item('c', 2, 0)],
    passes: [['c', 'b', 'a']],
    maxComparisons: 1,
  });

  assert.equal(result.comparisons, 1);
  assert.equal(result.inconclusive, true);
  assert.equal(result.complete, false);
});
