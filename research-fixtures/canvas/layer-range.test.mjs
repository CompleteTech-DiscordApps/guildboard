import assert from 'node:assert/strict';
import test from 'node:test';
import { updateLayerRangeSelection } from './layer-range.mjs';

const id = (tail) => `00000000-0000-4000-8000-${tail.padStart(12, '0')}`;
const element = (tail, index, fields = {}) => ({
  schemaVersion: 1,
  id: id(tail),
  index,
  isDeleted: false,
  ...fields,
});
const board = 'board-a';
const scene = [element('1', 'a0'), element('2', 'a1'), element('3', 'a2')];
const update = (previous, activeId, mode = 'additive', currentScene = scene, boardId = board) =>
  updateLayerRangeSelection({ scene: currentScene, previous, boardId, activeId, mode });

test('replace starts a new anchor and additive input extends, shrinks, and reverses around it', () => {
  const first = update(null, id('1'), 'replace');
  assert.deepEqual(first, {
    boardId: board,
    anchorId: id('1'),
    activeId: id('1'),
    selectedIds: [id('1')],
    retainedIds: [],
    vanishedIds: [],
    requiresFreshSelection: false,
  });
  const extended = update(first, id('3'));
  assert.deepEqual(extended.selectedIds, [id('1'), id('2'), id('3')]);
  const shrunk = update(extended, id('2'));
  assert.deepEqual(shrunk.selectedIds, [id('1'), id('2')]);
  const reversed = update(shrunk, id('3'));
  assert.deepEqual(reversed.selectedIds, [id('1'), id('2'), id('3')]);
  assert.equal(reversed.anchorId, id('1'));
});

test('tied indices use projectLayerSelection ID ordering and tombstones are excluded', () => {
  const tied = [element('3', 'a0'), element('1', 'a0'), element('2', 'a1'), element('4', 'a2', { isDeleted: true })];
  const result = update(null, id('1'), 'replace', tied);
  const extended = update(result, id('2'), 'additive', tied);
  assert.deepEqual(extended.selectedIds, [id('1'), id('3'), id('2')]);
  assert.equal(extended.selectedIds.includes(id('4')), false);
});

test('current scene reordering defines the range and output order', () => {
  const initial = update(null, id('1'), 'replace');
  const reordered = [element('3', 'a0'), element('1', 'a1'), element('2', 'a2')];
  const result = update(initial, id('2'), 'additive', reordered);
  assert.deepEqual(result.selectedIds, [id('1'), id('2')]);
});

test('a removed anchor requires a fresh selection and discards the stale range', () => {
  const initial = update(null, id('1'), 'replace');
  const result = update(initial, id('3'), 'additive', [element('2', 'a1'), element('3', 'a2')]);
  assert.equal(result.requiresFreshSelection, true);
  assert.equal(result.anchorId, id('3'));
  assert.deepEqual(result.selectedIds, [id('3')]);
  assert.deepEqual(result.vanishedIds, [id('1')]);
});

test('a removed active endpoint is pruned while the live anchor remains', () => {
  const initial = update(null, id('1'), 'replace');
  const extended = update(initial, id('3'));
  const result = update(extended, id('3'), 'additive', [element('1', 'a0'), element('2', 'a1')]);
  assert.equal(result.requiresFreshSelection, false);
  assert.equal(result.anchorId, id('1'));
  assert.equal(result.activeId, null);
  assert.deepEqual(result.selectedIds, [id('1'), id('2')]);
  assert.deepEqual(result.vanishedIds, [id('3')]);
});

test('empty scenes return a detached empty selection', () => {
  const previous = update(null, id('1'), 'replace');
  const result = update(previous, null, 'additive', []);
  assert.deepEqual(result.selectedIds, []);
  assert.equal(result.anchorId, null);
  assert.equal(result.activeId, null);
  assert.deepEqual(result.vanishedIds, [id('1')]);
});

test('switching boards resets colliding IDs to a fresh range', () => {
  const previous = update(null, id('1'), 'replace');
  const result = update(previous, id('2'), 'additive', scene, 'board-b');
  assert.equal(result.boardId, 'board-b');
  assert.equal(result.anchorId, id('2'));
  assert.deepEqual(result.selectedIds, [id('2')]);
  assert.equal(result.requiresFreshSelection, false);
});

test('replace is explicit, additive selection is pruned and all returned arrays are detached', () => {
  const original = update(null, id('1'), 'replace');
  const extended = update(original, id('3'));
  const replacement = update(extended, id('2'), 'replace');
  assert.equal(replacement.anchorId, id('2'));
  assert.deepEqual(replacement.selectedIds, [id('2')]);
  extended.selectedIds.push(id('99'));
  assert.deepEqual(replacement.selectedIds, [id('2')]);
  assert.notStrictEqual(replacement.selectedIds, extended.selectedIds);
  assert.notStrictEqual(replacement.vanishedIds, extended.vanishedIds);
  assert.deepEqual(original.selectedIds, [id('1')]);
});

test('additive input retains a pre-existing selection outside the changing range', () => {
  const initial = updateLayerRangeSelection({
    scene,
    previous: null,
    selectedIds: [id('3')],
    boardId: board,
    activeId: id('1'),
    mode: 'additive',
  });
  assert.deepEqual(initial.selectedIds, [id('1'), id('3')]);
  const extended = update(initial, id('2'));
  assert.deepEqual(extended.selectedIds, [id('1'), id('2'), id('3')]);
  const shrunk = update(extended, id('1'));
  assert.deepEqual(shrunk.selectedIds, [id('1'), id('3')]);
});

test('invalid inputs fail with TypeError or RangeError', () => {
  assert.throws(() => updateLayerRangeSelection(null), TypeError);
  assert.throws(() => updateLayerRangeSelection({ scene: {}, boardId: board, activeId: id('1'), mode: 'replace' }), TypeError);
  assert.throws(() => update(null, id('1'), 'extend'), RangeError);
  assert.throws(() => update(null, 1, 'replace'), TypeError);
});
