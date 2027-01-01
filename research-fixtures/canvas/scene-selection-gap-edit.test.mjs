import assert from 'node:assert/strict';
import test from 'node:test';
import { previewSelectionGapEdit } from './scene-selection-gap-edit.mjs';

const box = (id, x, y, width, height, fields = {}) => ({
  id, type: 'rectangle', isDeleted: false, x, y, width, height, ...fields,
});

test('lays out heterogeneous boxes on both sides of a stationary interior box', () => {
  const scene = [
    box('a', 50, 8, 9, 7),
    box('b', -30, 13, 4, 11),
    box('c', 100, 21, 12, 5),
    box('d', 7, 34, 6, 3),
    box('untouched', 88, -5, 2, 2),
  ];
  const result = previewSelectionGapEdit(scene, ['a', 'b', 'c', 'd'], {
    axis: 'x', gap: 2, fixedId: 'c',
  });

  assert.deepEqual(result.map(({ x, y, width, height }) => ({ x, y, width, height })), [
    { x: 83, y: 8, width: 9, height: 7 },
    { x: 94, y: 13, width: 4, height: 11 },
    { x: 100, y: 21, width: 12, height: 5 },
    { x: 114, y: 34, width: 6, height: 3 },
    { x: 88, y: -5, width: 2, height: 2 },
  ]);
  assert.deepEqual(result.map(({ id }) => id), scene.map(({ id }) => id));
  assert.deepEqual(scene.map(({ x }) => x), [50, -30, 100, 7, 88]);
});

test('supports vertical layouts, fractional gaps, and boxes already touching', () => {
  const scene = [box('top', 9, 0, 4, 3), box('fixed', 15, 10, 8, 5), box('bottom', -2, 15, 2, 7)];
  const result = previewSelectionGapEdit(scene, ['top', 'fixed', 'bottom'], {
    axis: 'y', gap: 0.5, fixedId: 'fixed',
  });

  assert.deepEqual(result.map(({ x, y }) => [x, y]), [[9, 6.5], [15, 10], [-2, 15.5]]);
  assert.equal(result[0].width, 4);
  assert.equal(result[2].height, 7);
});

test('treats the supplied order as authoritative when spatial order is reversed', () => {
  const scene = [box('first', 200, 0, 10, 4), box('fixed', 50, 0, 10, 4), box('last', -40, 0, 10, 4)];
  const result = previewSelectionGapEdit(scene, ['first', 'fixed', 'last'], {
    axis: 'x', gap: 3, fixedId: 'fixed',
  });

  assert.deepEqual(result.map(({ x }) => x), [37, 50, 63]);
});

test('reapplication returns the same preview', () => {
  const scene = [box('a', 5, 0, 10, 2), box('b', 20, 0, 3, 2), box('c', 44, 0, 7, 2)];
  const order = ['a', 'b', 'c'];
  const options = { axis: 'x', gap: 1.25, fixedId: 'b' };
  const once = previewSelectionGapEdit(scene, order, options);
  const twice = previewSelectionGapEdit(once, order, options);

  assert.deepEqual(twice, once);
});

test('allows a locked box that needs no movement and rejects a locked box that would move', () => {
  const aligned = [box('a', 0, 0, 5, 2), box('fixed', 6, 0, 5, 2), box('c', 12, 0, 5, 2, { locked: true })];
  assert.deepEqual(previewSelectionGapEdit(aligned, ['a', 'fixed', 'c'], {
    axis: 'x', gap: 1, fixedId: 'fixed',
  }), aligned);

  const blocked = aligned.map((item) => item.id === 'c' ? { ...item, x: 20 } : item);
  assert.throws(() => previewSelectionGapEdit(blocked, ['a', 'fixed', 'c'], {
    axis: 'x', gap: 1, fixedId: 'fixed',
  }), /locked box c would need to move/);
});

test('rejects a second explicit fixed member when the requested layout would move it', () => {
  const scene = [box('a', 0, 0, 4, 2), box('fixed', 10, 0, 4, 2), box('c', 40, 0, 4, 2)];
  assert.throws(() => previewSelectionGapEdit(scene, ['a', 'fixed', 'c'], {
    axis: 'x', gap: 2, fixedId: 'fixed', fixedIds: ['c'],
  }), /fixed box c would need to move/);
});

test('rejects invalid requests and layouts outside the supplied bounds', () => {
  const scene = [box('a', 0, 0, 4, 2), box('fixed', 10, 0, 4, 2), box('c', 20, 0, 4, 2)];
  assert.throws(() => previewSelectionGapEdit(scene, ['a', 'fixed', 'c'], {
    axis: 'z', gap: 2, fixedId: 'fixed',
  }), /axis must be x or y/);
  assert.throws(() => previewSelectionGapEdit(scene, ['a', 'fixed', 'c'], {
    axis: 'x', gap: -1, fixedId: 'fixed',
  }), /gap must be a finite non-negative number/);
  assert.throws(() => previewSelectionGapEdit(scene, ['a', 'fixed', 'c'], {
    axis: 'x', gap: 2, fixedId: 'fixed', bounds: { min: -100, max: 15 },
  }), /layout exceeds bounds/);
  assert.throws(() => previewSelectionGapEdit(scene, ['a', 'fixed', 'c'], {
    axis: 'x', gap: 2, fixedId: 'fixed', fixedIds: ['a'],
  }), /fixed box a would need to move/);
  assert.throws(() => previewSelectionGapEdit(scene, ['a', 'fixed', 'c'], {
    axis: 'x', gap: 2, fixedId: 'fixed', fixedIds: ['outside'],
  }), /fixed box outside is missing/);
});
