import assert from 'node:assert/strict';
import test from 'node:test';
import {sceneBounds} from './scene-bounds.mjs';

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10,
  `expected ${actual} to be close to ${expected}`);
const rectangle = (x, y, width, height, angle = 0) => ({x, y, width, height, angle});

test('empty and deleted-only scenes have an explicit empty result', () => {
  assert.equal(sceneBounds([]), null);
  assert.equal(sceneBounds([{isDeleted: true}]), null);
});

test('unrotated rectangles return their measured bounds', () => {
  assert.deepEqual(sceneBounds([rectangle(-4, -7, 10, 6)]), {
    minX: -4, minY: -7, maxX: 6, maxY: -1,
  });
});

test('quarter turns project all corners about the rectangle center', () => {
  const bounds = sceneBounds([rectangle(2, 3, 8, 4, Math.PI / 2)]);
  close(bounds.minX, 4);
  close(bounds.maxX, 8);
  close(bounds.minY, 1);
  close(bounds.maxY, 9);
});

test('arbitrary rotations use the extrema of all four projected corners', () => {
  const bounds = sceneBounds([rectangle(0, 0, 6, 2, Math.PI / 4)]);
  close(bounds.minX, 3 - 2 * Math.SQRT2);
  close(bounds.maxX, 3 + 2 * Math.SQRT2);
  close(bounds.minY, 1 - 2 * Math.SQRT2);
  close(bounds.maxY, 1 + 2 * Math.SQRT2);
});

test('zero-width lines and negative coordinates remain measurable', () => {
  assert.deepEqual(sceneBounds([rectangle(-5, -3, 0, 8)]), {
    minX: -5, minY: -3, maxX: -5, maxY: 5,
  });
});

test('overlapping live elements combine into one content extent', () => {
  assert.deepEqual(sceneBounds([
    rectangle(0, 0, 10, 10),
    rectangle(5, -4, 10, 8),
    {...rectangle(-100, -100, 1, 1), isDeleted: true},
  ]), {minX: 0, minY: -4, maxX: 15, maxY: 10});
});

test('input permutation does not change the combined extent', () => {
  const elements = [rectangle(-3, 4, 7, 2, 0.2), rectangle(8, -5, 1, 9, -0.7)];
  assert.deepEqual(sceneBounds(elements), sceneBounds([...elements].reverse()));
});

test('frozen input and elements are not mutated', () => {
  const first = Object.freeze(rectangle(-2, 3, 6, 4, 0.3));
  const deleted = Object.freeze({...rectangle(200, 200, 2, 2), isDeleted: true});
  const elements = Object.freeze([first, deleted]);
  const before = structuredClone(elements);
  sceneBounds(elements);
  assert.deepEqual(elements, before);
});

test('rejects invalid live dimensions, coordinates, and rotation', () => {
  for (const element of [
    rectangle(0, 0, -1, 2),
    rectangle(0, 0, 1, -2),
    rectangle(NaN, 0, 1, 2),
    rectangle(0, Infinity, 1, 2),
    rectangle(0, 0, 1, 2, NaN),
  ]) assert.throws(() => sceneBounds([element]), RangeError);
});

test('rejects arithmetic overflow without returning partial bounds', () => {
  assert.throws(() => sceneBounds([
    rectangle(0, 0, 1, 1),
    rectangle(Number.MAX_VALUE, 0, Number.MAX_VALUE, 1),
  ]), RangeError);
  assert.throws(() => sceneBounds([rectangle(0, 0, Number.MAX_VALUE, Number.MAX_VALUE, Math.PI / 4)]), RangeError);
});

test('ignores deleted invalid geometry and rejects an invalid collection', () => {
  assert.equal(sceneBounds([{isDeleted: true, x: NaN, y: NaN, width: -1, height: Infinity}]), null);
  assert.throws(() => sceneBounds(null), TypeError);
  assert.throws(() => sceneBounds([null]), TypeError);
});
