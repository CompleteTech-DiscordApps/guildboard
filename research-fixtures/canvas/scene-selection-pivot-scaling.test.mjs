import assert from 'node:assert/strict';
import test from 'node:test';
import { captureSelectionPivotScaling } from './scene-selection-pivot-scaling.mjs';

const left = Object.freeze({
  id: 'left', x: -40, y: -10, width: 10, height: 8,
  minWidth: 5, maxWidth: 20, minHeight: 6, maxHeight: 16,
});
const right = Object.freeze({
  id: 'right', x: -10, y: -30, width: 20, height: 12,
  minWidth: 12, maxWidth: 60, minHeight: 3, maxHeight: 18,
});
const group = Object.freeze([left, right]);

test('intersects size ratios and expands around a corner with different limiting members', () => {
  const capture = captureSelectionPivotScaling(group, 'bottom-right');
  assert.deepEqual(capture.pivot, { x: 10, y: -2 });
  assert.deepEqual(capture.intervals, {
    x: { min: 0.6, max: 2, minIds: ['right'], maxIds: ['left'] },
    y: { min: 0.75, max: 1.5, minIds: ['left'], maxIds: ['right'] },
  });
  assert.deepEqual(capture.preview(3, 2), {
    ok: true,
    scale: { x: 2, y: 1.5 },
    clampedBy: { x: ['left'], y: ['right'] },
    boxes: [
      { id: 'left', x: -90, y: -14, width: 20, height: 12 },
      { id: 'right', x: -30, y: -44, width: 40, height: 18 },
    ],
  });
});

test('shrinking uses the tightest minima and preserves proportional gaps', () => {
  const capture = captureSelectionPivotScaling(group, 'top-left');
  assert.deepEqual(capture.preview(0.2, 0.3), {
    ok: true,
    scale: { x: 0.6, y: 0.75 },
    clampedBy: { x: ['right'], y: ['left'] },
    boxes: [
      { id: 'left', x: -40, y: -15, width: 6, height: 6 },
      { id: 'right', x: -22, y: -30, width: 12, height: 9 },
    ],
  });
});

test('an interior member can limit expansion and shrinkage in the same preview', () => {
  const middle = {
    id: 'middle', x: -23, y: -16, width: 6, height: 4,
    minWidth: 2, maxWidth: 9, minHeight: 5, maxHeight: 7,
  };
  const capture = captureSelectionPivotScaling([left, middle, right], 'top-right');
  assert.deepEqual(capture.preview(10, 0.1), {
    ok: true,
    scale: { x: 1.5, y: 1.25 },
    clampedBy: { x: ['middle'], y: ['middle'] },
    boxes: [
      { id: 'left', x: -65, y: -5, width: 15, height: 10 },
      { id: 'middle', x: -39.5, y: -12.5, width: 9, height: 5 },
      { id: 'right', x: -20, y: -30, width: 30, height: 15 },
    ],
  });
});

test('each fixed corner stays put when one axis expands and the other shrinks', () => {
  for (const [corner, x, y] of [
    ['top-left', -40, -30], ['top-right', 10, -30],
    ['bottom-left', -40, -2], ['bottom-right', 10, -2],
  ]) {
    const capture = captureSelectionPivotScaling(group, corner);
    const result = capture.preview(1.25, 0.875);
    assert.deepEqual(capture.pivot, { x, y });
    assert.deepEqual(result.clampedBy, { x: [], y: [] });
    const [a, b] = result.boxes;
    assert.equal(x === -40 ? a.x : b.x + b.width, x);
    assert.equal(y === -30 ? b.y : a.y + a.height, y);
    assert.equal(b.x - a.x, 1.25 * (right.x - left.x));
    assert.equal(b.y - a.y, 0.875 * (right.y - left.y));
    assert.equal(b.x + b.width - a.x, 50 * 1.25);
    assert.equal(a.y + a.height - b.y, 28 * 0.875);
  }
});

test('reports all ties in capture order and leaves the other axis independent', () => {
  const twin = { ...right, maxWidth: 40, minHeight: 9 };
  const capture = captureSelectionPivotScaling([twin, left], 'bottom-left');
  assert.deepEqual(capture.intervals.x.maxIds, ['right', 'left']);
  assert.deepEqual(capture.intervals.y.minIds, ['right', 'left']);
  const result = capture.preview(5, 1.25);
  assert.deepEqual(result.clampedBy, { x: ['right', 'left'], y: [] });
  assert.deepEqual(result.scale, { x: 2, y: 1.25 });
  assert.deepEqual(capture.preview(2, 0.75).clampedBy, { x: [], y: [] });
  assert.deepEqual(capture.preview(1, 0.5).clampedBy.y, ['right', 'left']);
});

test('a fixed-size member pins the group and a single shared endpoint is feasible', () => {
  const fixed = { ...left, minWidth: 10, maxWidth: 10, minHeight: 8, maxHeight: 8 };
  const capture = captureSelectionPivotScaling([fixed, right], 'top-right');
  const result = capture.preview(4, 0.25);
  assert.deepEqual(result.scale, { x: 1, y: 1 });
  assert.deepEqual(result.clampedBy, { x: ['left'], y: ['left'] });
  assert.deepEqual(result.boxes, [
    { id: 'left', x: -40, y: -10, width: 10, height: 8 },
    { id: 'right', x: -10, y: -30, width: 20, height: 12 },
  ]);

  const touching = captureSelectionPivotScaling([left, { ...right, minWidth: 40 }], 'top-left');
  assert.deepEqual(touching.intervals.x, { min: 2, max: 2, minIds: ['right'], maxIds: ['left'] });
  assert.deepEqual(touching.preview(1, 1.25).scale, { x: 2, y: 1.25 });
  assert.deepEqual(touching.preview(3, 1.25).clampedBy.x, ['left']);
});

test('conflicts on either or both axes identify the bounds and yield no partial preview', () => {
  for (const [limits, axes] of [
    [{ minWidth: 18 }, ['x']],
    [{ minHeight: 14 }, ['y']],
    [{ minWidth: 18, minHeight: 14 }, ['x', 'y']],
  ]) {
    const input = [{ ...left, ...limits }, { ...right, maxWidth: 30 }];
    const before = structuredClone(input);
    const capture = captureSelectionPivotScaling(input, 'top-left');
    for (const axis of axes) {
      const interval = capture.intervals[axis];
      assert.ok(interval.min > interval.max);
      assert.deepEqual(interval.minIds, ['left']);
      assert.deepEqual(interval.maxIds, ['right']);
    }
    assert.deepEqual(capture.preview(1.2, 0.9), { ok: false, reason: 'incompatible-bounds', axes });
    assert.deepEqual(input, before);
  }
});

test('previews use only the original capture, even after input and result edits', () => {
  const input = structuredClone(group);
  const capture = captureSelectionPivotScaling(input, 'bottom-right');
  const first = capture.preview(4, 0.8);
  const expected = structuredClone(first);
  assert.deepEqual(input, group);
  input[0].x = 700;
  input[0].maxWidth = 999;
  input.pop();
  first.boxes[0].x = 0;
  first.clampedBy.x.pop();
  const other = capture.preview(0.9, 1.2);
  assert.deepEqual(other.scale, { x: 0.9, y: 1.2 });
  assert.deepEqual(capture.preview(4, 0.8), expected);
  assert.deepEqual(capture.intervals.x.maxIds, ['left']);
  capture.pivot.x = 400;
  capture.intervals.x.max = 3;
  capture.intervals.x.maxIds.length = 0;
  assert.deepEqual(capture.preview(4, 0.8), expected);
});

test('rejects invalid groups, duplicate IDs, missing members and unsupported geometry', () => {
  for (const input of [null, {}, [], [left, left], [left, null], Array(2)]) {
    assert.throws(() => captureSelectionPivotScaling(input, 'top-left'));
  }
  const hundred = Array.from({ length: 100 }, (_, i) => ({ ...left, id: String(i) }));
  assert.equal(captureSelectionPivotScaling(hundred, 'top-left').preview(1, 1.3).boxes.length, 100);
  assert.throws(() => captureSelectionPivotScaling([...hundred, right], 'top-left'), /100/);
  assert.throws(() => captureSelectionPivotScaling(group, 'center'), /corner/);
  for (const fields of [
    { id: '' }, { id: 1 }, { id: 'a'.repeat(65) },
    { x: NaN }, { x: '0' }, { y: Infinity }, { width: 0 }, { height: -1 },
    { angle: 0.3 }, { type: 'arrow', points: [[0, 0], [1, 2]] },
  ]) {
    assert.throws(() => captureSelectionPivotScaling([left, { ...right, ...fields }], 'top-left'));
  }
});

test('rejects missing, nonpositive, nonfinite, inverted or unrepresentable bounds', () => {
  for (const fields of [
    { minWidth: undefined }, { maxWidth: '30' }, { minHeight: null }, { maxHeight: Infinity },
    { minWidth: 0 }, { minHeight: -1 }, { maxHeight: NaN }, { maxWidth: 11 }, { maxHeight: 2 },
    { minHeight: Number.MIN_VALUE }, { x: 0, width: Number.MIN_VALUE },
  ]) {
    const input = [left, { ...right, ...fields }];
    const before = structuredClone(input);
    assert.throws(() => captureSelectionPivotScaling(input, 'bottom-right'), /bound|scale/);
    assert.deepEqual(input, before);
  }
});

test('rejects an invalid scale on either axis without spoiling later previews', () => {
  const capture = captureSelectionPivotScaling(group, 'top-right');
  for (const bad of [0, -0.5, NaN, Infinity, null, '2', undefined]) {
    assert.throws(() => capture.preview(bad, 2), /scale/);
    assert.throws(() => capture.preview(2, bad), /scale/);
  }
  assert.deepEqual(capture.preview(1.75, 0.5).scale, { x: 1.75, y: 0.75 });
});

test('a fractional endpoint preserves the exact supplied dimension', () => {
  const box = { ...left, width: 100, minWidth: 29, maxWidth: 120 };
  const result = captureSelectionPivotScaling([box], 'top-right').preview(0.1, 1.25);
  assert.equal(result.boxes[0].width, 29);
  assert.equal(result.boxes[0].x, 31);
});

test('distinguishes a rounded gap from a shared endpoint even at extreme sizes', () => {
  // Ordinary cross products would underflow or overflow in the last two cases.
  for (const unit of [1, 2 ** -700, 2 ** 700]) {
    const a = { ...left, x: 0, width: 100 * unit, minWidth: 29 * unit, maxWidth: 100 * unit };
    const b = { ...right, x: 0, width: a.width, minWidth: unit, maxWidth: a.width * 0.29 };
    assert.ok(b.maxWidth < a.minWidth);
    assert.equal(b.maxWidth / b.width, a.minWidth / a.width);
    const gap = captureSelectionPivotScaling([a, b], 'top-left');
    assert.deepEqual(gap.preview(0.29, 1), {
      ok: false, reason: 'incompatible-bounds', axes: ['x'],
    });

    const shared = captureSelectionPivotScaling([a, { ...b, maxWidth: a.minWidth }], 'top-left');
    assert.deepEqual(shared.preview(1, 1).boxes.map(box => box.width), [a.minWidth, a.minWidth]);
  }
});

test('only exact ties limit the scale and all members use the same ratio', () => {
  const below = 100 * 0.29;
  const a = {
    id: 'a', x: 0, y: 0, width: 100, height: 100,
    minWidth: 1, maxWidth: 29, minHeight: 29, maxHeight: 100,
  };
  const b = { ...a, id: 'b', x: 100, y: 100, maxWidth: below, minHeight: below };
  const c = { ...a, id: 'c', width: 200, height: 200, maxWidth: 2 * below, minHeight: 58 };
  const capture = captureSelectionPivotScaling([a, b, c], 'top-left');
  assert.deepEqual(capture.intervals.x.maxIds, ['b', 'c']);
  assert.deepEqual(capture.intervals.y.minIds, ['a', 'c']);
  const result = capture.preview(1, 0.1);
  assert.deepEqual(result.clampedBy, { x: ['b', 'c'], y: ['a', 'c'] });
  assert.deepEqual(result.boxes.map(box => box.width), [below, below, 2 * below]);
  assert.deepEqual(result.boxes.map(box => box.height), [29, 29, 58]);
  assert.equal(result.boxes[1].x, below);
  assert.equal(result.boxes[1].y, 29);
});

test('chooses the requested side of a narrow interval whose endpoints round alike', () => {
  const box = { ...left, width: 100, minWidth: 100 * 0.29, maxWidth: 29 };
  const capture = captureSelectionPivotScaling([box], 'top-left');
  assert.equal(capture.preview(1, 1).boxes[0].width, box.maxWidth);
  assert.equal(capture.preview(0.1, 1).boxes[0].width, box.minWidth);
  assert.deepEqual(capture.preview(0.29, 1).clampedBy.x, []);
});

test('a subnormal clamp rounds each final size once even when the reported scale is unchanged', () => {
  const unit = Number.MIN_VALUE;
  const a = { ...left, x: 0, width: 2, minWidth: 2 * unit, maxWidth: 3 * unit };
  const b = { ...a, id: 'b', width: 1, minWidth: unit };
  const c = { ...a, id: 'c', width: 3, minWidth: 3 * unit, maxWidth: 6 * unit };
  const capture = captureSelectionPivotScaling([a, b, c], 'top-left');
  const result = capture.preview(2 * unit, 1);
  // The exact maximum is 1.5 units. The other widths round from 1.5 and 4.5 to even.
  assert.equal(result.scale.x, 2 * unit);
  assert.deepEqual(result.clampedBy.x, ['left']);
  assert.deepEqual(result.boxes.map(box => box.width), [3 * unit, 2 * unit, 4 * unit]);
});

test('equal starts stay aligned when distinct right and bottom edges round alike', () => {
  const start = 524288;
  const small = 3 * 2 ** -35;
  for (const large of [2 ** -33, 5 * 2 ** -35]) {
    assert.equal(start + small, start + large);
    const a = {
      id: 'a', x: start, y: start, width: large, height: large,
      minWidth: 96, minHeight: 96, maxWidth: 256, maxHeight: 256,
    };
    const b = { ...a, id: 'b', width: small, height: small };
    const expected = start + large - large * 2 ** 40;
    for (const corner of ['top-right', 'bottom-left', 'bottom-right']) {
      const capture = captureSelectionPivotScaling([b, a], corner);
      const result = capture.preview(1, 1);
      assert.deepEqual(result.scale, { x: 2 ** 40, y: 2 ** 40 });
      for (const box of result.boxes) {
        assert.equal(box.x, corner === 'bottom-left' ? start : expected);
        assert.equal(box.y, corner === 'top-right' ? start : expected);
      }
    }
  }
});

test('overflow in the last member aborts the entire preview', () => {
  const far = { ...right, x: 1e308, width: 1e307, minWidth: 1e306, maxWidth: 3e307 };
  const capture = captureSelectionPivotScaling([left, far], 'top-left');
  assert.throws(() => capture.preview(2, 1.1), /geometry/);
  assert.equal(capture.preview(1, 1.1).boxes[1].x, far.x);
  assert.throws(() => captureSelectionPivotScaling(
    [{ ...far, x: Number.MAX_VALUE }], 'bottom-right',
  ), /geometry/);
});
