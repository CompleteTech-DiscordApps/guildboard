import assert from 'node:assert/strict';
import test from 'node:test';
import {SceneOverlapCycle} from './scene-overlap-cycle.mjs';

const id = (tail) => `00000000-0000-4000-8000-${tail.padStart(12, '0')}`;
const element = (tail, index, fields = {}) => ({
  schemaVersion: 1,
  id: id(tail),
  elementRevision: '1',
  type: 'rectangle',
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  angle: 0,
  strokeColor: '#000000',
  backgroundColor: 'transparent',
  strokeWidth: 1,
  opacity: 100,
  index,
  groupIds: [],
  isDeleted: false,
  link: null,
  locked: false,
  boundTextId: null,
  ...fields,
});

const scene = [
  element('1', 'a0', {groupIds: [id('8')]}),
  element('2', 'a1'),
  element('3', 'a2'),
  element('4', 'a3', {isDeleted: true}),
];
const hits = [id('1'), id('2'), id('3')];

test('starts at the topmost live hit, cycles forward with wraparound and cycles backward', () => {
  const cycle = new SceneOverlapCycle();
  assert.equal(cycle.cycle({scene, hitIds: hits}), id('3'));
  assert.equal(cycle.cycle({scene, hitIds: hits, direction: 1}), id('1'));
  assert.equal(cycle.cycle({scene, hitIds: hits, direction: -1}), id('3'));
  assert.equal(cycle.cycle({scene, hitIds: hits, direction: -1}), id('2'));
});

test('vanished and tombstoned hits are ignored; duplicate hits yield one candidate each', () => {
  const cycle = new SceneOverlapCycle();
  const selected = cycle.cycle({scene, hitIds: [id('1'), id('1'), id('4'), id('9'), id('3')]});
  assert.equal(selected, id('3'));
  assert.equal(cycle.cycle({scene, hitIds: [id('1'), id('1'), id('4'), id('9'), id('3')]}), id('1'));
});

test('equal layer indices use projectLayerSelection ID ordering', () => {
  const tiedScene = [element('b', 'a0'), element('a', 'a0'), element('c', 'a1')];
  const cycle = new SceneOverlapCycle();
  assert.equal(cycle.cycle({scene: tiedScene, hitIds: [id('b'), id('a'), id('c')]}), id('c'));
  assert.equal(cycle.cycle({scene: tiedScene, hitIds: [id('b'), id('a'), id('c')], direction: -1}), id('b'));
});

test('hit set, layer order, board context, and supplied pointer anchor invalidate the cursor', () => {
  const cycle = new SceneOverlapCycle();
  const base = {scene, hitIds: hits, boardContext: 'board-a', pointerAnchor: {x: 20, y: 30}};
  assert.equal(cycle.cycle(base), id('3'));
  assert.equal(cycle.cycle(base), id('1'));

  assert.equal(cycle.cycle({...base, hitIds: [id('1'), id('2'), id('3'), id('9')]}), id('3'));
  const reordered = [element('1', 'a0', {groupIds: [id('8')]}), element('2', 'a2'), element('3', 'a1'), scene[3]];
  assert.equal(cycle.cycle({...base, scene: reordered}), id('2'));
  assert.equal(cycle.cycle({...base, boardContext: 'board-b'}), id('3'));
  assert.equal(cycle.cycle({...base, pointerAnchor: {x: 21, y: 30}}), id('3'));
});

test('empty and all-vanished hit sets return null and clear the active candidate', () => {
  const cycle = new SceneOverlapCycle();
  assert.equal(cycle.cycle({scene, hitIds: hits}), id('3'));
  assert.equal(cycle.cycle({scene, hitIds: []}), null);
  assert.equal(cycle.cycle({scene, hitIds: [id('9')]}), null);
  assert.equal(cycle.cycle({scene, hitIds: hits}), id('3'));
});

test('input permutations produce the same cycle and never change layers or groups', () => {
  const permutations = [hits, [...hits].reverse(), [hits[1], hits[2], hits[0]]];
  const before = structuredClone(scene);
  const results = permutations.map((hitIds) => {
    const cycle = new SceneOverlapCycle();
    return [
      cycle.cycle({scene, hitIds}),
      cycle.cycle({scene, hitIds}),
      cycle.cycle({scene, hitIds, direction: -1}),
    ];
  });
  assert.deepEqual(results, permutations.map(() => [id('3'), id('1'), id('3')]));
  assert.deepEqual(scene, before);
});

test('rejects an invalid direction or supplied pointer anchor', () => {
  const cycle = new SceneOverlapCycle();
  assert.throws(() => cycle.cycle({scene, hitIds: hits, direction: 0}), TypeError);
  assert.throws(() => cycle.cycle({scene, hitIds: hits, pointerAnchor: {x: NaN, y: 0}}), TypeError);
});
