import assert from 'node:assert/strict';
import test from 'node:test';
import {snapSelectionPreview} from './canvas-snap-guides.mjs';

const box = (x, y, width = 10, height = 10) => ({x, y, width, height});
const selected = (id, x, y, extra = {}) => ({id, x, y, width: 10, height: 10, ...extra});
const target = (id, x, y, width = 10, height = 10, extra = {}) => ({
  id, x, y, width, height, ...extra,
});
const run = (overrides = {}) => snapSelectionPreview({
  movingBounds: box(0, 0),
  stationaryBounds: [],
  selection: [selected('move-a', 0, 0), selected('move-b', 20, 10)],
  zoom: 1,
  tolerancePx: 5,
  ...overrides,
});

test('screen tolerance converts to board units at fractional zoom', () => {
  const result = run({
    movingBounds: box(0, 0, 10, 10),
    stationaryBounds: [target('stationary', 17.5, -40)],
    zoom: 2,
    tolerancePx: 20,
  });
  assert.equal(result.offset.x, 7.5);
  assert.equal(result.offset.y, 0);
  assert.equal(result.candidates.x[0].distanceBoard, 7.5);
  assert.equal(result.toleranceBoard, 10);
});

test('an alignment just inside screen tolerance is included and one just outside is excluded', () => {
  const inside = run({stationaryBounds: [target('inside', 14.999, 100)], zoom: 2, tolerancePx: 10});
  const outside = run({stationaryBounds: [target('outside', 15.001, 100)], zoom: 2, tolerancePx: 10});
  assert.ok(Math.abs(inside.offset.x - 4.999) < 1e-12);
  assert.deepEqual(outside.candidates.x, []);
  assert.equal(outside.offset.x, 0);
});

test('axes choose independently when different stationary shapes are closest', () => {
  const result = run({stationaryBounds: [target('x-target', 13, 100), target('y-target', 100, 14)]});
  assert.equal(result.offset.x, 3);
  assert.equal(result.offset.y, 4);
  assert.deepEqual(result.guides.map(({axis}) => axis), ['x', 'y']);
});

test('chosen guide spans include the fully translated moving bounds', () => {
  for (const {targets, offset, endpoints} of [
    {
      targets: [target('x-target', 13, -100), target('y-target', 100, 14)],
      offset: {x: 3, y: 4},
      endpoints: [[{x: 13, y: -100}, {x: 13, y: 14}], [{x: 3, y: 14}, {x: 110, y: 14}]],
    },
    {
      targets: [target('x-target', -13, 100), target('y-target', -100, -14)],
      offset: {x: -3, y: -4},
      endpoints: [[{x: -3, y: -4}, {x: -3, y: 110}], [{x: -100, y: -4}, {x: 7, y: -4}]],
    },
    {
      targets: [target('x-target', 13, -100)],
      offset: {x: 3, y: 0},
      endpoints: [[{x: 13, y: -100}, {x: 13, y: 10}]],
    },
  ]) {
    const result = run({stationaryBounds: targets});
    assert.deepEqual(result.offset, offset);
    assert.deepEqual(result.guides.map(({start, end}) => [start, end]), endpoints);
  }
});

test('coincident edges produce zero offset and complete guide endpoints', () => {
  const result = run({
    movingBounds: box(2, 3, 10, 12),
    stationaryBounds: [target('same-left', 2, -4, 10, 5)],
  });
  const guide = result.guides.find(({axis, movingAnchor, stationaryAnchor}) =>
    axis === 'x' && movingAnchor === 'left' && stationaryAnchor === 'left');
  assert.ok(guide);
  assert.equal(guide.offset, 0);
  assert.equal(result.offset.y, -2);
  assert.deepEqual(guide.start, {x: 2, y: -4});
  assert.deepEqual(guide.end, {x: 2, y: 13});
});

test('selected and deleted stationary shapes are excluded', () => {
  const result = run({
    selection: [selected('moving', 0, 0), selected('also-moving', 20, 20)],
    stationaryBounds: [
      target('also-moving', 10, 10),
      target('deleted', 11, 11, 10, 10, {isDeleted: true}),
      target('available', 30, 40),
    ],
  });
  assert.ok(result.candidates.x.every(({stationaryId}) => stationaryId === 'available'));
  assert.ok(result.candidates.y.every(({stationaryId}) => stationaryId === 'available'));
});

test('negative coordinates are aligned without clamping', () => {
  const result = run({
    movingBounds: box(-40, -30),
    stationaryBounds: [target('negative', -25, -18)],
  });
  assert.equal(result.offset.x, 5);
  assert.equal(result.offset.y, 2);
  assert.deepEqual(result.selection.map(({x, y}) => [x, y]), [[5, 2], [25, 12]]);
});

test('nearest candidate wins and equal-distance ties are stable across input permutations', () => {
  const stationaryBounds = [target('z-target', 14, 100), target('a-target', -14, 100)];
  const first = run({stationaryBounds});
  const second = run({stationaryBounds: [...stationaryBounds].reverse()});
  assert.equal(first.offset.x, -4);
  assert.deepEqual(second, first);
  assert.equal(first.guides.find(({axis}) => axis === 'x').stationaryId, 'a-target');
});

test('one common translation is applied to a detached selection preview only', () => {
  const selection = [selected('a', 0, 0, {meta: {keep: true}}), selected('b', 20, 30)];
  const before = structuredClone(selection);
  const result = run({selection, stationaryBounds: [target('snap', 13, 100)]});
  assert.deepEqual(selection, before);
  assert.deepEqual(result.selection.map(({x, y}) => [x, y]), [[3, 0], [23, 30]]);
  assert.notStrictEqual(result.selection, selection);
  assert.notStrictEqual(result.selection[0], selection[0]);
  assert.strictEqual(result.selection[0].meta, selection[0].meta);
});

test('bypass returns the unchanged detached preview with no guides or candidate choices', () => {
  const selection = [selected('a', 0, 0), selected('b', 20, 30)];
  const result = run({selection, stationaryBounds: [target('snap', 13, 100)], bypass: true});
  assert.deepEqual(result.offset, {x: 0, y: 0});
  assert.deepEqual(result.guides, []);
  assert.deepEqual(result.candidates, {x: [], y: []});
  assert.deepEqual(result.selection, selection);
  assert.notStrictEqual(result.selection, selection);
});

test('invalid bounds, zoom, tolerance and collections are rejected', () => {
  for (const invalid of [
    {movingBounds: box(Number.NaN, 0)},
    {movingBounds: box(0, 0, -1, 2)},
    {stationaryBounds: [target('bad', 0, 0, Infinity, 1)]},
    {stationaryBounds: [target('bad', Number.MAX_VALUE, 0, Number.MAX_VALUE, 1)]},
    {stationaryBounds: [target('bad', 0, 0, 10, 10, {isDeleted: 'yes'})]},
    {selection: [selected('bad', 0, 0, {height: -1})]},
    {zoom: 0},
    {zoom: Infinity},
    {tolerancePx: -1},
    {tolerancePx: Number.NaN},
    {stationaryBounds: null},
    {selection: 'not-an-array'},
  ]) assert.throws(() => run(invalid), TypeError);
});

test('invalid IDs and duplicate selected IDs are handled explicitly', () => {
  assert.throws(() => run({selection: [selected('', 0, 0)]}), TypeError);
  assert.throws(() => run({stationaryBounds: [target('', 0, 0)]}), TypeError);
  assert.throws(() => run({stationaryBounds: [target('duplicate', 0, 0), target('duplicate', 10, 10)]}), TypeError);
  const result = run({
    selection: [selected('moving', 0, 0), selected('moving', 20, 20)],
    stationaryBounds: [target('moving', 10, 10), target('target', 33, 100)],
  });
  assert.ok(result.candidates.x.every(({stationaryId}) => stationaryId === 'target'));
});
