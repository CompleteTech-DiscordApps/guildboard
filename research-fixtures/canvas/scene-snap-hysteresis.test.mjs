import assert from 'node:assert/strict';
import test from 'node:test';
import { snapSelectionPreview } from './canvas-snap-guides.mjs';
import { beginSceneSnapHysteresis } from './scene-snap-hysteresis.mjs';

const point = (x, y) => ({ x, y });
const box = (id, x, y, width = 0, height = 0) => ({ id, x, y, width, height });
const start = (options = {}) => beginSceneSnapHysteresis({
  selection: [box('moving', 0, 0)],
  pointerDown: point(0, 0),
  capturePx: 2,
  releasePx: 5,
  ...options,
});
const sample = (drag, x, y, stationaryBounds, zoom = 1) =>
  drag.preview({ pointer: point(x, y), stationaryBounds, zoom });
const empty = { offset: point(0, 0), guides: [] };

test('first capture matches the existing guide calculation for the whole selection', () => {
  const selection = [box('a', -20, -15, 5, 5), box('b', -5, 0, 5, 10)];
  const stationaryBounds = [box('a', -17, -11), box('t', -6, 13, 20, 20)];
  const expected = snapSelectionPreview({
    selection, stationaryBounds, movingBounds: { x: -17, y: -11, width: 20, height: 25 },
    zoom: 1.5, tolerancePx: 2,
  });
  assert.deepEqual(expected.offset, point(1, -1));
  const actual = sample(start({ selection }), 3, 4, stationaryBounds, 1.5);
  assert.deepEqual(actual, { offset: expected.offset, guides: expected.guides });
});

test('ties, jitter and a direct switch beyond release are independent of target order', () => {
  const left = box('a', 10, 100);
  const right = box('b', 14, 100);
  for (const targets of [[left, right], [right, left]]) {
    const drag = start();
    const reversed = [...targets].reverse();
    for (const x of [12, 11.75, 12.25, 14, 15]) {
      const result = sample(drag, x, 0, x > 12 ? reversed : targets);
      assert.deepEqual(result.offset, point(10 - x, 0));
      assert.equal(result.guides.length, 1);
      assert.equal(result.guides[0].stationaryId, 'a');
    }
    const switched = sample(drag, 15.25, 0, targets);
    assert.equal(switched.guides[0].stationaryId, 'b');
    assert.deepEqual(switched.offset, point(-1.25, 0));
    assert.equal(sample(drag, 10, 0, reversed).guides[0].stationaryId, 'b');
  }
});

test('capture and release include equality and use the current zoom on every sample', () => {
  const drag = start();
  const targets = [box('t', 0, 100)];
  assert.deepEqual(sample(drag, -1.001, 0, targets, 2), empty);
  assert.equal(sample(drag, -1, 0, targets, 2).offset.x, 1);
  assert.equal(sample(drag, -2.5, 0, targets, 2).offset.x, 2.5);
  assert.deepEqual(sample(drag, -2.5, 0, targets, 2.001), empty);
  assert.deepEqual(sample(drag, -2.5, 0, targets, 1), empty);
  assert.equal(sample(drag, -2.5, 0, targets, 0.5).offset.x, 2.5);
  assert.equal(sample(drag, 10, 0, targets, 0.5).offset.x, -10);
  assert.deepEqual(sample(drag, 10.001, 0, targets, 0.5), empty);
});

test('zero capture distinguishes coincidence from no guide, even at equal thresholds', () => {
  const drag = start({ capturePx: 0, releasePx: 0 });
  const targets = [box('t', 0, 100)];
  assert.equal(sample(drag, 0, 0, targets).guides.length, 1);
  assert.deepEqual(sample(drag, 0.001, 0, targets), empty);
});

test('holding a guide pins both anchors even when another pair on the same box is closer', () => {
  const drag = start({ selection: [box('moving', 0, 0, 8, 10)] });
  const targets = [box('t', 20, 100, 8, 10)];
  assert.equal(sample(drag, 11, 0, targets).offset.x, 1);
  const held = sample(drag, 16, 0, targets);
  assert.deepEqual(held.guides, [{
    axis: 'x', stationaryId: 't', movingAnchor: 'right', stationaryAnchor: 'left',
    offset: -4, distanceBoard: 4, start: point(20, 0), end: point(20, 110),
  }]);
  const next = sample(drag, 18, 0, targets);
  assert.equal(next.guides[0].movingAnchor, 'left');
  assert.equal(next.offset.x, 2);
});

test('each axis releases independently and spans use both final corrections', () => {
  const drag = start({ selection: [box('s', 0, 0, 20, 30)] });
  const targets = [box('vertical', 20, -100), box('horizontal', -100, 30)];
  sample(drag, -1, -2, targets);
  const both = sample(drag, 4, 5, targets);
  assert.deepEqual(both.offset, point(-4, -5));
  assert.deepEqual(both.guides.map(g => [g.axis, g.start, g.end]), [
    ['x', point(20, -100), point(20, 30)],
    ['y', point(-100, 30), point(20, 30)],
  ]);
  const yOnly = sample(drag, 6, 4, targets);
  assert.deepEqual(yOnly.offset, point(0, -4));
  assert.deepEqual(yOnly.guides.map(g => g.axis), ['y']);
  assert.deepEqual(yOnly.guides[0].end, point(26, 30));
  sample(drag, 0, 4, targets);
  const xOnly = sample(drag, 4, 6, targets);
  assert.deepEqual(xOnly.offset, point(-4, 0));
  assert.deepEqual(xOnly.guides.map(g => g.axis), ['x']);
  assert.deepEqual(xOnly.guides[0].end, point(20, 36));
});

test('moved anchors lose retention per axis, including a resized center at the same ID', () => {
  const drag = start();
  const target = box('t', 0, 0, 20, 20);
  sample(drag, 10, 10, [target]);
  target.width = 22;
  const result = sample(drag, 14, 14, [target]);
  assert.deepEqual(result.offset, point(0, -4));
  assert.deepEqual(result.guides.map(g => [g.axis, g.stationaryAnchor]), [['y', 'center']]);
  assert.deepEqual(result.guides[0].end, point(22, 10));
  target.y = 1;
  assert.deepEqual(sample(drag, 14, 14, [target]), empty);
  assert.deepEqual(sample(drag, 12, 12, [target]).offset, point(-1, -1));
});

test('deleted, absent, selected and replacement targets cannot inherit a held guide', () => {
  const target = box('t', 10, 100);
  for (const current of [[], [{ ...target, isDeleted: true }], [box('other', 10, 100)],
    [box('moving', 14, 100)]]) {
    const drag = start();
    sample(drag, 10, 0, [target]);
    assert.deepEqual(sample(drag, 14, 0, current), empty);
    assert.deepEqual(sample(drag, 14, 0, [target]), empty);
  }
  const drag = start();
  sample(drag, 10, 0, [target]);
  const replacement = sample(drag, 14, 0, [{ ...target, isDeleted: true }, box('new', 13, 100)]);
  assert.equal(replacement.guides[0].stationaryId, 'new');
});

test('repeated sessions use the unsnapped selection union and pointer-down origin without drift', () => {
  const selection = Object.freeze([Object.freeze(box('a', -20, 0, 10, 4)),
    Object.freeze(box('b', 0, 0, 10, 4))]);
  const pointerDown = Object.freeze(point(30, -50));
  const targets = Object.freeze([Object.freeze(box('t', 20, 100))]);
  for (let i = 0; i < 10; i++) {
    const drag = start({ selection, pointerDown });
    assert.deepEqual(sample(drag, 44, -50, targets), empty);
    const first = sample(drag, 39, -50, targets);
    assert.deepEqual(first.offset, point(1, 0));
    first.guides[0].stationaryId = 'changed';
    first.guides[0].start.x = -1;
    for (const x of [44, 44, 37, 40, 44]) {
      const preview = sample(drag, x, -50, targets);
      assert.deepEqual(preview.offset, point(40 - x, 0));
      assert.equal(preview.guides[0].start.x, 20);
      assert.equal(preview.guides[0].stationaryId, 't');
    }
    assert.deepEqual(sample(drag, 30, -50, targets), empty);
    sample(drag, 40, -50, targets);
    assert.deepEqual(drag.cancel(), empty);
    assert.deepEqual(drag.cancel(), empty);
    assert.throws(() => sample(drag, 40, -50, targets), /cancelled/);
  }
});

test('concurrent sessions snapshot caller-owned origins and hold different guides', () => {
  const selection = [box('s', 1, 0)];
  const pointerDown = point(10, 0);
  const first = start({ selection, pointerDown });
  const second = start({ selection, pointerDown });
  selection[0].x = 500;
  pointerDown.x = -50;
  const targets = [box('a', 1, 100), box('b', 5, 100)];
  sample(first, 10, 0, targets);
  sample(second, 14, 0, targets);
  assert.equal(sample(first, 12, 0, targets).offset.x, -2);
  assert.equal(sample(second, 12, 0, targets).offset.x, 2);
  first.cancel();
  assert.equal(sample(second, 10, 0, targets).offset.x, 4);
});

test('both distances must be explicit, finite and ordered, with a valid drag origin', () => {
  for (const invalid of [
    { capturePx: undefined }, { releasePx: undefined }, { capturePx: -1 },
    { releasePx: 1 }, { capturePx: NaN }, { releasePx: Infinity }, { releasePx: '5' },
    { pointerDown: point(0, Infinity) }, { selection: [] }, { selection: Array(1) },
    { selection: [box('s', 0, 0, -1)] }, { selection: [box('s', NaN, 0)] },
    { selection: [box('s', 0, 0), box('s', 1, 1)] },
    { selection: [{ ...box('s', 0, 0), isDeleted: true }] },
    { selection: [box('s', -Number.MAX_VALUE, 0), box('t', Number.MAX_VALUE, 0)] },
  ]) assert.throws(() => start(invalid));
});

test('invalid samples and overflows reject atomically without changing either held axis', () => {
  const drag = start();
  const target = box('t', 0, 0);
  sample(drag, 0, 0, [target]);
  for (const zoom of [0, -1, NaN, Infinity, Number.MIN_VALUE, '1']) {
    assert.throws(() => sample(drag, 20, 20, [], zoom));
  }
  for (const targets of [null, Array(1), [target, target], [box('', 0, 0)],
    [box('t'.repeat(129), 0, 0)], [box('t', 1, NaN)], [box('t', 1, 0, -1)],
    [box('t', 0, Number.MAX_VALUE, 0, Number.MAX_VALUE)]]) {
    assert.throws(() => sample(drag, 20, 20, targets));
  }
  assert.throws(() => sample(drag, 20, Infinity, []));
  assert.throws(() => sample(drag, NaN, 20, []));
  assert.deepEqual(sample(drag, 4, 4, [target]).offset, point(-4, -4));

  const max = Number.MAX_VALUE;
  const extreme = start({ pointerDown: point(-max, 0) });
  assert.throws(() => sample(extreme, max, 0, []));
  const wide = start({ selection: [box('s', 0, 0, max, 0)] });
  assert.throws(() => sample(wide, max, 0, []));
  const far = start({ capturePx: max, releasePx: max, selection: [box('s', 0, 0, max, 0)] });
  assert.throws(() => sample(far, 0, 0, [box('t', max * 0.625, 0)]));
});

test('a finite raw drag and finite correction must also compose into a finite displacement', () => {
  const max = Number.MAX_VALUE;
  const drag = start({ capturePx: max, releasePx: max, selection: [box('s', -max, 0)] });
  assert.throws(() => sample(drag, max, 0, [box('t', max, 0)]), RangeError);
});

test('candidate work is capped before reading entries, even for excluded targets', () => {
  const oversized = (count) => Object.defineProperty(Array(count), 0, {
    get() { assert.fail('over-limit entries must not be read'); },
  });
  assert.throws(() => start({ selection: oversized(101) }), RangeError);
  const selection = Array.from({ length: 100 }, (_, i) => box('s' + i, 0, 0));
  const drag = start({ selection });
  const targets = Array.from({ length: 500 }, (_, i) => box('t' + i, 1, 1));
  assert.deepEqual(sample(drag, 0, 0, targets).offset, point(1, 1));
  assert.throws(() => sample(drag, 20, 20, oversized(501)), RangeError);
  const deleted = Array.from({ length: 501 }, (_, i) => ({ ...box('d' + i, 0, 0), isDeleted: true }));
  assert.throws(() => sample(drag, 20, 20, deleted), RangeError);
  assert.deepEqual(sample(drag, 5, 5, [targets[0]]).offset, point(-4, -4));
});
