import assert from 'node:assert/strict';
import test from 'node:test';
import { beginSceneDragTranslation } from './scene-drag-translation.mjs';

const id = (tail) => `00000000-0000-4000-8000-${tail.padStart(12, '0')}`;
const element = (tail, index, fields = {}) => ({
  schemaVersion: 1,
  id: id(tail),
  elementRevision: '1',
  type: 'rectangle',
  x: Number(tail) * 10,
  y: Number(tail) * -5,
  width: 10,
  height: 20,
  angle: 0.25,
  strokeColor: '#000000',
  backgroundColor: 'transparent',
  strokeWidth: 1,
  opacity: 100,
  index,
  groupIds: [id('8')],
  isDeleted: false,
  link: null,
  locked: false,
  boundTextId: null,
  ...fields,
});

const makeScene = () => [
  element('1', 'a0'),
  element('2', 'a1', { angle: 1.2, groupIds: [id('8'), id('9')] }),
  element('3', 'a2'),
];
const point = (x, y) => ({ x, y });

test('selection order does not affect the preview; layer order and element metadata remain intact', () => {
  const scene = makeScene();
  const first = beginSceneDragTranslation(scene, [id('2'), id('1')], point(4, 8));
  const reversed = beginSceneDragTranslation(scene, [id('1'), id('2')], point(4, 8));

  const preview = first.preview(point(9, 3));
  assert.deepEqual(preview, reversed.preview(point(9, 3)));
  assert.equal(preview.complete, true);
  assert.deepEqual(preview.scene.map((item) => item.id), scene.map((item) => item.id));
  assert.deepEqual(preview.scene.slice(0, 2).map(({ x, y }) => ({ x, y })), [
    { x: 15, y: -10 },
    { x: 25, y: -15 },
  ]);
  assert.equal(preview.scene[1].angle, scene[1].angle);
  assert.deepEqual(preview.scene[1].groupIds, scene[1].groupIds);
  assert.deepEqual(scene.map(({ x, y }) => ({ x, y })), [
    { x: 10, y: -5 }, { x: 20, y: -10 }, { x: 30, y: -15 },
  ]);
});

test('each move sample is derived from pointer-down positions, including coalesced and repeated samples', () => {
  const scene = makeScene();
  const drag = beginSceneDragTranslation(scene, [id('1'), id('2')], point(20, 30));
  const first = drag.preview(point(25, 35));
  const coalesced = drag.preview(point(32, 39));
  const repeated = drag.preview(point(32, 39));

  assert.deepEqual(first.scene.slice(0, 2).map(({ x, y }) => [x, y]), [[15, 0], [25, -5]]);
  assert.deepEqual(coalesced, repeated);
  assert.deepEqual(coalesced.scene.slice(0, 2).map(({ x, y }) => [x, y]), [[22, 4], [32, -1]]);
});

test('negative offsets and returning to origin produce baseline-relative previews and a separate final delta', () => {
  const scene = makeScene();
  const drag = beginSceneDragTranslation(scene, [id('1'), id('2')], point(10, 10));
  assert.deepEqual(drag.preview(point(4, 2)).scene.slice(0, 2).map(({ x, y }) => [x, y]), [[4, -13], [14, -18]]);
  assert.deepEqual(drag.preview(point(10, 10)).scene.slice(0, 2).map(({ x, y }) => [x, y]), [[10, -5], [20, -10]]);
  assert.deepEqual(drag.finish(point(7, 15)), {
    complete: true,
    delta: [
      { id: id('1'), dx: -3, dy: 5 },
      { id: id('2'), dx: -3, dy: 5 },
    ],
  });
});

test('cancellation returns no geometry delta', () => {
  const drag = beginSceneDragTranslation(makeScene(), [id('1')], point(0, 0));
  drag.preview(point(50, -20));
  assert.deepEqual(drag.cancel(), { complete: false, cancelled: true, delta: null });
});

test('a vanished selected target makes the whole preview and finish incomplete', () => {
  const scene = makeScene();
  const drag = beginSceneDragTranslation(scene, [id('1'), id('2')], point(0, 0));
  const current = [scene[0], { ...scene[1], isDeleted: true }, scene[2]];
  assert.deepEqual(drag.preview(point(3, 4), current), {
    complete: false, reason: 'vanished-target', scene: null,
  });
  assert.deepEqual(drag.finish(point(3, 4), current), {
    complete: false, reason: 'vanished-target', delta: null,
  });
});

test('an initially vanished selection is incomplete with no partial result', () => {
  const scene = makeScene();
  const drag = beginSceneDragTranslation(scene, [id('1'), id('99')], point(0, 0));
  assert.deepEqual(drag.preview(point(1, 1)), {
    complete: false, reason: 'vanished-target', scene: null,
  });
  assert.deepEqual(drag.finish(point(1, 1)), {
    complete: false, reason: 'vanished-target', delta: null,
  });
});

test('unrepresentable pointer displacement or target coordinates yields no partial result', () => {
  const scene = makeScene();
  const drag = beginSceneDragTranslation(scene, [id('1'), id('2')], point(0, 0));
  assert.equal(drag.preview(point(Number.MAX_VALUE, 0)).complete, true);
  assert.deepEqual(drag.finish(point(Number.MAX_VALUE, 0)), {
    complete: true,
    delta: [
      { id: id('1'), dx: Number.MAX_VALUE, dy: 0 },
      { id: id('2'), dx: Number.MAX_VALUE, dy: 0 },
    ],
  });

  const overflow = makeScene();
  overflow[1] = { ...overflow[1], x: Number.MAX_VALUE };
  const overflowingDrag = beginSceneDragTranslation(overflow, [id('1'), id('2')], point(0, 0));
  assert.deepEqual(overflowingDrag.preview(point(1e292, 0)), {
    complete: false, reason: 'unrepresentable-coordinate', scene: null,
  });

  const overflowingDisplacement = beginSceneDragTranslation(scene, [id('1')], point(-Number.MAX_VALUE, 0));
  assert.deepEqual(overflowingDisplacement.finish(point(Number.MAX_VALUE, 0)), {
    complete: false, reason: 'unrepresentable-coordinate', delta: null,
  });
});

test('frozen input scene, elements, selection and pointer samples are not mutated', () => {
  const scene = makeScene().map((item) => Object.freeze({ ...item, groupIds: Object.freeze(item.groupIds) }));
  Object.freeze(scene);
  const selectedIds = Object.freeze([id('1'), id('2')]);
  const pointerDown = Object.freeze(point(2, 3));
  const pointerMove = Object.freeze(point(9, -1));
  const drag = beginSceneDragTranslation(scene, selectedIds, pointerDown);

  const preview = drag.preview(pointerMove);
  preview.scene[0].x = 999;
  assert.deepEqual(scene.map(({ x, y }) => [x, y]), [[10, -5], [20, -10], [30, -15]]);
  assert.deepEqual(selectedIds, [id('1'), id('2')]);
  assert.deepEqual(pointerDown, point(2, 3));
  assert.deepEqual(pointerMove, point(9, -1));
  assert.deepEqual(drag.preview(pointerMove).scene.map(({ x, y }) => [x, y]), [[17, -9], [27, -14], [30, -15]]);
});

test('preview nested metadata is detached from the input and each later preview', () => {
  const scene = makeScene();
  const drag = beginSceneDragTranslation(scene, [id('1'), id('2')], point(0, 0));
  const first = drag.preview(point(3, 4));

  first.scene[1].groupIds.push(id('10'));
  assert.deepEqual(scene[1].groupIds, [id('8'), id('9')]);
  assert.deepEqual(drag.preview(point(5, 6)).scene[1].groupIds, [id('8'), id('9')]);
});

test('invalid initial containers and pointer coordinates are rejected', () => {
  assert.throws(() => beginSceneDragTranslation(null, [], point(0, 0)), TypeError);
  assert.throws(() => beginSceneDragTranslation([], 'not-an-array', point(0, 0)), TypeError);
  assert.throws(() => beginSceneDragTranslation([], [], point(NaN, 0)), TypeError);
});
