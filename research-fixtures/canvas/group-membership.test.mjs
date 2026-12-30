import assert from 'node:assert/strict';
import test from 'node:test';
import {compareGroupMembership} from './group-membership.mjs';

const group = (id, groupIds, extra = {}) => ({id, groupIds, ...extra});
const byElement = (rows, id) => rows.filter(row => row.elementId === id);

test('reports a consistent rename by stable membership, including shared nested groups', () => {
  const before = [
    group('a', ['outer-old', 'inner-old']),
    group('b', ['outer-old', 'inner-old']),
    group('c', ['outer-old', 'inner-old']),
  ];
  const after = [
    group('c', ['outer-new', 'inner-new']),
    group('a', ['outer-new', 'inner-new']),
    group('b', ['outer-new', 'inner-new']),
  ];
  const result = compareGroupMembership(before, after);
  assert.deepEqual(result.renames, [
    {level: 0, beforeGroupId: 'outer-old', afterGroupId: 'outer-new', members: ['a', 'b', 'c']},
    {level: 1, beforeGroupId: 'inner-old', afterGroupId: 'inner-new', members: ['a', 'b', 'c']},
  ]);
  assert.deepEqual(result.changes, {split: [], merged: [], added: [], missing: [], nesting: []});
});

test('reports sibling groups and a split by each affected element', () => {
  const before = [group('a', ['old']), group('b', ['old']), group('c', ['old'])];
  const after = [group('a', ['left']), group('b', ['left']), group('c', ['right'])];
  const result = compareGroupMembership(before, after);
  assert.equal(result.changes.split.length, 3);
  assert.deepEqual(byElement(result.changes.split, 'a')[0].afterGroupIds, ['left']);
  assert.deepEqual(byElement(result.changes.split, 'c')[0].afterGroupIds, ['right']);
  assert.equal(result.changes.added.length, 3);
  assert.equal(result.changes.missing.length, 3);
});

test('reports a merge by element', () => {
  const before = [group('a', ['left']), group('b', ['left']), group('c', ['right'])];
  const after = [group('a', ['joined']), group('b', ['joined']), group('c', ['joined'])];
  const result = compareGroupMembership(before, after);
  assert.deepEqual(result.changes.merged.map(row => row.elementId), ['a', 'b', 'c']);
  assert.deepEqual(byElement(result.changes.merged, 'c')[0].beforeGroupIds, ['right']);
});

test('ignores tombstones and reports added and missing live memberships', () => {
  const before = [group('a', ['one']), group('b', ['one']),
    group('gone', ['old'], {isDeleted: true})];
  const after = [group('a', ['two']), group('c', ['two']),
    group('gone', ['ignored'], {isDeleted: true})];
  const result = compareGroupMembership(before, after);
  assert.deepEqual(result.before.map(item => item.members), [['a', 'b']]);
  assert.deepEqual(result.after.map(item => item.members), [['a', 'c']]);
  assert.deepEqual(result.changes.missing.map(row => row.elementId), ['a', 'b']);
  assert.deepEqual(result.changes.added.map(row => row.elementId), ['a', 'c']);
  assert.equal(result.changes.missing.some(row => row.elementId === 'gone'), false);
});

test('preserves equal member sets at distinct nesting levels and identifies nesting changes', () => {
  const before = [group('a', ['outer', 'inner']), group('b', ['outer', 'inner'])];
  const after = [group('a', ['renamed']), group('b', ['renamed'])];
  const result = compareGroupMembership(before, after);
  assert.deepEqual(result.before.map(item => [item.level, item.members]), [
    [0, ['a', 'b']], [1, ['a', 'b']],
  ]);
  assert.deepEqual(result.after.map(item => [item.level, item.members]), [[0, ['a', 'b']]]);
  assert.deepEqual(result.changes.nesting.map(row => row.elementId), ['a', 'b']);
  assert.equal(result.changes.nesting[0].afterDepth, 1);
  assert.equal(result.changes.missing.some(row => row.level === 1), true);
});

test('retains singleton groups and is stable when element arrays are reordered', () => {
  const before = [group('b', ['sibling']), group('a', ['single'])];
  const after = [group('a', ['renamed-single']), group('b', ['renamed-sibling'])];
  assert.deepEqual(compareGroupMembership(before, after),
    compareGroupMembership(before.slice().reverse(), after.slice().reverse()));
  assert.deepEqual(compareGroupMembership(before, after).before.map(item => item.members), [['b'], ['a']]);
});

test('rejects repeated group IDs in one element and duplicate element IDs', () => {
  assert.throws(() => compareGroupMembership([group('a', ['x', 'x'])], []), /groupIds must not repeat/);
  assert.throws(() => compareGroupMembership([group('a', []), group('a', [])], []), /duplicate element id/);
});

test('rejects malformed scenes and group identifiers', () => {
  assert.throws(() => compareGroupMembership({}, []), /before must be an array/);
  assert.throws(() => compareGroupMembership([null], []), /must be an element object/);
  assert.throws(() => compareGroupMembership([group('', [])], []), /id must be a non-empty string/);
  assert.throws(() => compareGroupMembership([group('a', 'g')], []), /groupIds must be an array/);
  assert.throws(() => compareGroupMembership([group('a', [4])], []), /non-empty strings/);
});
