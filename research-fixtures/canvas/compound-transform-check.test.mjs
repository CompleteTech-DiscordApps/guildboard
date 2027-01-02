import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkCompoundTransform} from './compound-transform-check.mjs';

const rect = (id, x, y, extra = {}) => ({
  id, type: 'rectangle', x, y, width: 20, height: 12, isDeleted: false, ...extra,
});

test('all selected rectangles move by one negative offset and peers stay exact', () => {
  const before = [rect('a', 30, 50), rect('b', 70, 50), rect('peer', 300, -10),
    rect('deleted', 11, 13, {isDeleted: true})];
  const after = [rect('a', 19, 31), rect('b', 59, 31), structuredClone(before[2]),
    structuredClone(before[3])];
  const result = checkCompoundTransform({before, after, selected: ['a', 'b'], dx: -11, dy: -19});
  assert.equal(result.ok, true);
  assert.equal(result.partialMovement, false);
  assert.deepEqual(result.missingMembers, []);
  assert.deepEqual(result.unintendedPeerEdits, []);
});

test('a stationary selected member is reported as partial movement', () => {
  const before = [rect('a', 0, 0), rect('b', 30, 0)];
  const after = [rect('a', 5, 7), structuredClone(before[1])];
  const result = checkCompoundTransform({before, after, selected: ['a', 'b'], dx: 5, dy: 7});
  assert.equal(result.ok, false);
  assert.equal(result.partialMovement, true);
  assert.deepEqual(result.movedMembers, ['a']);
  assert.deepEqual(result.notMovedMembers, ['b']);
});

test('missing selected IDs are reported without being inferred from nearby peers', () => {
  const before = [rect('a', 0, 0), rect('b', 30, 0), rect('peer', 31, 0)];
  const after = [rect('a', 4, 2), rect('peer', 31, 0)];
  const result = checkCompoundTransform({before, after, selected: ['a', 'b'], dx: 4, dy: 2});
  assert.equal(result.ok, false);
  assert.equal(result.partialMovement, false);
  assert.deepEqual(result.missingMembers, ['b']);
});

test('duplicate selection entries are reported once and do not double-count movement', () => {
  const before = [rect('a', 2, 3)];
  const after = [rect('a', 7, 1)];
  const result = checkCompoundTransform({before, after, selected: ['a', 'a'], dx: 5, dy: -2});
  assert.equal(result.ok, false);
  assert.deepEqual(result.duplicateSelections, ['a']);
  assert.deepEqual(result.movedMembers, ['a']);
});

test('zero displacement is valid when the complete scene remains unchanged', () => {
  const before = [rect('a', -2, 8), rect('peer', 8, -2), rect('dead', 4, 5, {isDeleted: true})];
  const result = checkCompoundTransform({before, after: structuredClone(before), selected: ['a'], dx: 0, dy: 0});
  assert.equal(result.ok, true);
  assert.equal(result.partialMovement, false);
  assert.deepEqual(result.movedMembers, ['a']);
});

test('any unselected peer or deleted-entry change is reported by ID', () => {
  const before = [rect('selected', 0, 0), rect('peer', 40, 0),
    rect('deleted', 10, 10, {isDeleted: true})];
  const after = [rect('selected', 3, 4), rect('peer', 41, 0),
    rect('deleted', 10, 10, {isDeleted: false})];
  const result = checkCompoundTransform({before, after, selected: ['selected'], dx: 3, dy: 4});
  assert.equal(result.ok, false);
  assert.deepEqual(result.unintendedPeerEdits, ['deleted', 'peer']);
});

test('selected dimensions and relative placement must remain unchanged', () => {
  const before = [rect('a', 0, 0), rect('b', 30, 0)];
  const after = [rect('a', 5, 6, {width: 21}), rect('b', 36, 6)];
  const result = checkCompoundTransform({before, after, selected: ['a', 'b'], dx: 5, dy: 6});
  assert.equal(result.ok, false);
  assert.deepEqual(result.invalidSelectedEdits, ['a', 'b']);
});

test('duplicate snapshot IDs and non-integer coordinates are rejected', () => {
  assert.throws(() => checkCompoundTransform({
    before: [rect('a', 0, 0), rect('a', 2, 2)], after: [rect('a', 1, 1)], selected: ['a'], dx: 1, dy: 1,
  }), /duplicate ID/);
  assert.throws(() => checkCompoundTransform({
    before: [rect('a', 0.5, 0)], after: [rect('a', 1, 0)], selected: ['a'], dx: 1, dy: 0,
  }), /integer/);
});
