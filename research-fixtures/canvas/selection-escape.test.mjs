import assert from 'node:assert/strict';
import test from 'node:test';
import {
  enterSelectionGroup,
  exitSelectionGroup,
  projectGroupSelection,
} from './selection-escape.mjs';

const id = tail => `00000000-0000-4000-8000-${String(tail).padStart(12, '0')}`;
const layer = (tail, index, groupIds = [], fields = {}) => ({
  schemaVersion: 1,
  id: id(tail),
  index,
  groupIds,
  isDeleted: false,
  ...fields,
});

const outer = id('101');
const inner = id('102');
const other = id('103');
const a = id('1');
const b = id('2');
const c = id('3');
const d = id('4');

const nestedScene = () => [
  layer('1', 'a0', [outer]),
  layer('2', 'a1', [outer, inner]),
  layer('3', 'a2', [outer, inner]),
  layer('4', 'a3', [outer]),
  layer('5', 'a4'),
  layer('6', 'a5', [other]),
];

test('projects siblings, selected members, and breadcrumb at the hit depth', () => {
  const scene = nestedScene();
  const selection = projectGroupSelection(scene, [c, a, b, d], c);
  assert.deepEqual(selection, {
    path: [outer, inner],
    breadcrumb: [outer, inner],
    siblings: [b, c],
    groups: [],
    requested: [a, b, c, d],
    selected: [b, c],
    vanished: [],
  });
});

test('enter and exit move one level while retaining only selected identities at that depth', () => {
  const scene = nestedScene();
  const root = projectGroupSelection(scene, [a, b, c], a);
  assert.deepEqual(root.path, [outer]);
  assert.deepEqual(root.siblings, [a, d]);
  assert.deepEqual(root.groups, [inner]);

  const entered = enterSelectionGroup(scene, root, inner);
  assert.deepEqual(entered.path, [outer, inner]);
  assert.deepEqual(entered.siblings, [b, c]);
  assert.deepEqual(entered.selected, [b, c]);

  const exited = exitSelectionGroup(scene, entered);
  assert.deepEqual(exited.path, [outer]);
  assert.deepEqual(exited.siblings, [a, d]);
  assert.deepEqual(exited.selected, [a]);
});

test('deleted members and unknown IDs are reported without substituting siblings', () => {
  const scene = nestedScene();
  scene[2].isDeleted = true;
  const selection = projectGroupSelection(scene, [c, d, b], b);
  assert.deepEqual(selection.siblings, [b]);
  assert.deepEqual(selection.requested, [b, d]);
  assert.deepEqual(selection.selected, [b]);
  assert.deepEqual(selection.vanished, [c]);
});

test('a removed ancestor reconciles to its parent by group identity, not repeated name', () => {
  const oldScene = [
    layer('1', 'a0', [outer]),
    layer('2', 'a1', [outer, inner], { groupName: 'Notes' }),
  ];
  const oldSelection = projectGroupSelection(oldScene, [b], b);
  const latest = [
    layer('1', 'a0', [outer]),
    layer('3', 'a1', [outer, other], { groupName: 'Notes' }),
  ];
  const reconciled = exitSelectionGroup(latest, oldSelection);
  assert.deepEqual(reconciled.path, [outer]);
  assert.deepEqual(reconciled.siblings, [a]);
  assert.deepEqual(reconciled.requested, []);
  assert.deepEqual(reconciled.selected, []);
  assert.deepEqual(reconciled.vanished, [b]);
});

test('requested ID order does not affect scene order, selection, or vanished IDs', () => {
  const scene = nestedScene();
  const forward = projectGroupSelection(scene, [c, b, id('9')], b);
  const backward = projectGroupSelection(scene, [id('9'), b, c], b);
  assert.deepEqual(backward, forward);
  assert.deepEqual(forward.siblings, [b, c]);
  assert.deepEqual(forward.selected, [b, c]);
  assert.deepEqual(forward.vanished, [id('9')]);
});

test('invalid ancestry cycles and inconsistent ancestry fail before projection', () => {
  assert.throws(() => projectGroupSelection([layer('1', 'a0', [id('1')])], [a], a), /cycle/);
  assert.throws(() => projectGroupSelection([
    layer('1', 'a0', [outer, inner]),
    layer('2', 'a1', [other, inner]),
  ], [a], a), /one parent path/);
});

test('entering a non-child group is rejected', () => {
  const selection = projectGroupSelection(nestedScene(), [a], a);
  assert.throws(() => enterSelectionGroup(nestedScene(), selection, other), RangeError);
  assert.throws(() => projectGroupSelection(nestedScene(), [a], id('99')), RangeError);
});
