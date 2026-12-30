import assert from 'node:assert/strict';
import test from 'node:test';
import { projectLayerSelection } from './layer-selection.mjs';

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
  element('3', 'a0', { groupIds: [id('8'), id('9')] }),
  element('2', 'a0'),
  element('1', 'a1'),
  element('4', 'a2', { isDeleted: true }),
];

test('selection order is independent of selected ID input permutation', () => {
  const selected = [id('3'), id('2'), id('1'), id('4'), id('5')];
  const first = projectLayerSelection(scene, selected);
  const second = projectLayerSelection(scene, [...selected].reverse());
  assert.deepEqual(first, {
    live: [id('2'), id('3'), id('1')],
    vanished: [id('4'), id('5')],
  });
  assert.deepEqual(second, first);
});

test('ties use exact ID order and ID comparison preserves case distinctions', () => {
  const lower = id('a');
  const upper = lower.toUpperCase();
  const tied = [element('b', 'a0'), element('a', 'a0')];
  assert.deepEqual(projectLayerSelection(tied, [id('b'), id('a')]).live, [id('a'), id('b')]);
  assert.deepEqual(projectLayerSelection([element('a', 'a0')], [upper, lower]), {
    live: [lower],
    vanished: [upper],
  });
});

test('duplicate selected IDs appear once and nested groups do not expand selection', () => {
  const nested = element('6', 'a0', { groupIds: [id('8'), id('9')] });
  const member = element('7', 'a1', { groupIds: [id('8')] });
  const result = projectLayerSelection([nested, member], [id('6'), id('6')]);
  assert.deepEqual(result, { live: [id('6')], vanished: [] });
});

test('remote reorder keeps selected identities while latest scene controls order', () => {
  const before = [element('1', 'a0'), element('2', 'a1'), element('3', 'a2')];
  const after = [element('1', 'a2'), element('2', 'a0'), element('3', 'a1')];
  const selectedIds = [id('1'), id('2')];

  const beforeProjection = projectLayerSelection(before, selectedIds);
  const afterProjection = projectLayerSelection(after, selectedIds);
  assert.deepEqual(beforeProjection, { live: [id('1'), id('2')], vanished: [] });
  assert.deepEqual(afterProjection, { live: [id('2'), id('1')], vanished: [] });
  assert.deepEqual(selectedIds, [id('1'), id('2')]);
});

test('returned arrays are detached from inputs and later projections', () => {
  const selectedIds = [id('1')];
  const projection = projectLayerSelection([element('1', 'a0')], selectedIds);
  selectedIds.push(id('2'));
  const later = projectLayerSelection([element('2', 'a0')], selectedIds);
  assert.deepEqual(projection, { live: [id('1')], vanished: [] });
  assert.notStrictEqual(projection.live, later.live);
  assert.notStrictEqual(projection.vanished, later.vanished);
});

test('invalid argument container or selected ID fails before producing a projection', () => {
  assert.throws(() => projectLayerSelection(null, []), TypeError);
  assert.throws(() => projectLayerSelection([], 'not-an-array'), TypeError);
  assert.throws(() => projectLayerSelection([], [id('1'), null]), TypeError);
});
