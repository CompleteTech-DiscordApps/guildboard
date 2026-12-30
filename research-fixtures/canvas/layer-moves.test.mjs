import assert from 'node:assert/strict';
import test from 'node:test';
import { previewLayerMove } from './layer-moves.mjs';

const id = (tail) => `00000000-0000-4000-8000-${tail.padStart(12, '0')}`;
const element = (tail, index, fields = {}) => ({
  id: id(tail),
  index,
  isDeleted: false,
  ...fields,
});

test('shuffled input uses index order and ID tie breaks', () => {
  const scene = [element('4', 'a3'), element('2', 'a1'), element('3', 'a2'), element('1', 'a0')];
  assert.deepEqual(previewLayerMove(scene, [id('3'), id('2')], 'forward'), {
    order: [id('1'), id('4'), id('2'), id('3')],
    changed: [id('4'), id('2'), id('3')],
    vanished: [],
  });

  const tied = [element('b', 'a0'), element('c', 'a1'), element('a', 'a0')];
  assert.deepEqual(previewLayerMove(tied, [id('a')], 'forward'), {
    order: [id('b'), id('a'), id('c')],
    changed: [id('b'), id('a')],
    vanished: [],
  });
});

test('contiguous runs move together and runs at an edge remain in place', () => {
  const scene = [1, 2, 3, 4, 5].map((n) => element(String(n), `a${n}`));
  assert.deepEqual(previewLayerMove(scene, [id('2'), id('3')], 'forward').order,
    [id('1'), id('4'), id('2'), id('3'), id('5')]);
  assert.deepEqual(previewLayerMove(scene, [id('1'), id('2')], 'backward'), {
    order: [id('1'), id('2'), id('3'), id('4'), id('5')], changed: [], vanished: [],
  });
  assert.deepEqual(previewLayerMove(scene, [id('4'), id('5')], 'forward').changed, []);
});

test('disjoint runs cross one live neighbor and inverse movement restores order', () => {
  const scene = [1, 2, 3, 4, 5, 6].map((n) => element(String(n), `a${n}`));
  const selection = [id('2'), id('5')];
  const forward = previewLayerMove(scene, selection, 'forward');
  assert.deepEqual(forward.order, [id('1'), id('3'), id('2'), id('4'), id('6'), id('5')]);
  assert.deepEqual(previewLayerMove(scene, selection, 'backward').order,
    [id('2'), id('1'), id('3'), id('5'), id('4'), id('6')]);
  const movedScene = forward.order.map((layerId, index) => element(layerId.slice(-1), `a${index}`));
  assert.deepEqual(previewLayerMove(movedScene, selection, 'backward').order,
    [id('1'), id('2'), id('3'), id('4'), id('5'), id('6')]);
});

test('front and back preserve order within the selection and among untouched layers', () => {
  const scene = [1, 2, 3, 4, 5].map((n) => element(String(n), `a${n}`));
  const selection = [id('4'), id('2')];
  assert.deepEqual(previewLayerMove(scene, selection, 'front').order,
    [id('1'), id('3'), id('5'), id('2'), id('4')]);
  assert.deepEqual(previewLayerMove(scene, selection, 'back').order,
    [id('2'), id('4'), id('1'), id('3'), id('5')]);
});

test('deleted and missing members are reported before a stale selection can move', () => {
  const scene = [element('1', 'a0'), element('2', 'a1'), element('3', 'a2', { isDeleted: true })];
  assert.deepEqual(previewLayerMove(scene, [id('1'), id('3'), id('9')], 'front'), {
    order: [id('1'), id('2')], changed: [], vanished: [id('3'), id('9')],
  });
});

test('frozen scene and selection stay unchanged; invalid directions are rejected', () => {
  const scene = Object.freeze([
    Object.freeze(element('1', 'a0')),
    Object.freeze(element('2', 'a1')),
    Object.freeze(element('3', 'a2')),
  ]);
  const selection = Object.freeze([id('2')]);
  assert.deepEqual(previewLayerMove(scene, selection, 'forward').order, [id('1'), id('3'), id('2')]);
  assert.deepEqual(selection, [id('2')]);
  assert.throws(() => previewLayerMove(scene, selection, 'up'), TypeError);
});
