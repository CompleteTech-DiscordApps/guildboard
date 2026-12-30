import assert from 'node:assert/strict';
import test from 'node:test';
import {previewPastePlacement} from './canvas-paste-placement.mjs';

const element = (id, fields = {}) => ({
  id,
  type: 'rectangle',
  x: 10,
  y: 20,
  width: 30,
  height: 40,
  angle: 0,
  groupIds: [],
  isDeleted: false,
  ...fields,
});
const bounds = {minX: -100, minY: -100, maxX: 100, maxY: 100};

test('repeated previews translate the frozen original by the same whole-selection delta', () => {
  const original = Object.freeze([
    Object.freeze(element('rotated', {x: 7, y: 13, angle: 0.7})),
    Object.freeze(element('bound-text', {type: 'text', x: 42, y: 22, containerId: 'box'})),
  ]);

  const first = previewPastePlacement(original, {x: 0, y: 0}, {x: 15, y: -5}, bounds);
  const second = previewPastePlacement(original, {x: 0, y: 0}, {x: 15, y: -5}, bounds);

  assert.deepEqual(first, [
    {...original[0], x: 22, y: 8},
    {...original[1], x: 57, y: 17},
  ]);
  assert.deepEqual(second, first);
  assert.equal(original[0].x, 7);
  assert.equal(original[1].y, 22);
  assert.notStrictEqual(first[0], original[0]);
});

test('each preview deeply detaches nested element data from the source and other previews', () => {
  const original = Object.freeze([
    Object.freeze(element('line', {
      points: [[0, 0], [10, 3]],
      groupIds: ['group-a'],
      startBinding: {elementId: 'box'},
    })),
  ]);

  const first = previewPastePlacement(original, {x: 0, y: 0}, {x: 5, y: -2}, bounds);
  const second = previewPastePlacement(original, {x: 0, y: 0}, {x: 5, y: -2}, bounds);

  first[0].points[1][0] = 99;
  first[0].startBinding.elementId = 'changed';
  first[0].groupIds.push('group-b');

  assert.deepEqual(original[0].points, [[0, 0], [10, 3]]);
  assert.deepEqual(original[0].startBinding, {elementId: 'box'});
  assert.deepEqual(original[0].groupIds, ['group-a']);
  assert.deepEqual(second[0].points, [[0, 0], [10, 3]]);
  assert.deepEqual(second[0].startBinding, {elementId: 'box'});
  assert.deepEqual(second[0].groupIds, ['group-a']);
  assert.notStrictEqual(first[0].points, original[0].points);
  assert.notStrictEqual(first[0].points, second[0].points);
});

test('supports negative targets and zero displacement', () => {
  const source = [element('one', {x: 4, y: 9})];
  assert.deepEqual(previewPastePlacement(source, {x: 3, y: 5}, {x: -7, y: -11}, bounds), [
    {...source[0], x: -6, y: -7},
  ]);
  assert.deepEqual(previewPastePlacement(source, {x: 3, y: 5}, {x: 3, y: 5}, bounds), source);
});

test('moves group members and a line while preserving local points and relationships', () => {
  const group = 'group-a';
  const source = [
    element('box', {x: 12, y: 17, angle: 1.2, groupIds: [group], boundTextId: 'label'}),
    element('label', {type: 'text', x: 16, y: 21, groupIds: [group], containerId: 'box'}),
    element('line', {type: 'line', x: -3, y: 8, width: 20, height: 6,
      points: [[0, 0], [10, 3], [20, 6]], groupIds: [group], startBinding: {elementId: 'box'}}),
  ];

  const result = previewPastePlacement(source, {x: 2, y: 3}, {x: 7, y: -4}, bounds);

  assert.deepEqual(result.map(({x, y}) => [x, y]), [[17, 10], [21, 14], [2, 1]]);
  assert.deepEqual(result[2].points, source[2].points);
  assert.deepEqual(result[2].startBinding, source[2].startBinding);
  assert.deepEqual(result.map(item => item.groupIds), [[group], [group], [group]]);
  assert.deepEqual(result[0].boundTextId, 'label');
  assert.equal(result[1].containerId, 'box');
});

test('rejects the complete preview when the last item overflows', () => {
  const source = [element('safe', {x: 0, y: 0}), element('last', {x: 8, y: 0})];
  assert.equal(previewPastePlacement(source, {x: 0, y: 0}, {x: 3, y: 0}, {
    minX: -10, minY: -10, maxX: 10, maxY: 10,
  }), null);
});

test('empty selection produces an empty preview', () => {
  assert.deepEqual(previewPastePlacement([], {x: 0, y: 0}, {x: 10, y: -10}, bounds), []);
});

test('rejects invalid coordinates and bounds rather than returning a partial preview', () => {
  const source = [element('one')];
  assert.throws(() => previewPastePlacement(source, {x: Infinity, y: 0}, {x: 0, y: 0}, bounds), TypeError);
  assert.throws(() => previewPastePlacement(source, {x: 0, y: 0}, {x: 0, y: 0}, {minX: 1, minY: 0, maxX: 0, maxY: 1}), RangeError);
});
