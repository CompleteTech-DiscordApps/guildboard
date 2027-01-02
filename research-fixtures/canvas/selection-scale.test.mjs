import assert from 'node:assert/strict';
import test from 'node:test';
import { previewSelectionScale } from './selection-scale.mjs';

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

const box = freeze({
  id: 'box', type: 'rectangle', x: -12, y: 8, width: 20, height: 6, angle: Math.PI / 3,
  groupIds: ['inner', 'outer'], locked: false, strokeWidth: 3, index: 'a0',
});
const path = freeze({
  id: 'path', type: 'line', x: 26, y: -9, width: 12, height: 10, angle: -Math.PI / 4,
  points: [{ x: 0, y: 4 }, { x: 5, y: 10 }, { x: 12, y: 0 }],
  startBinding: null, endBinding: null, groupIds: ['outer'], index: 'a2',
});
const bystander = freeze({ id: 'note', type: 'text', locked: true, text: 'unchanged', index: 'a1' });
const scene = freeze([box, bystander, path]);
const ids = freeze(['path', 'box']);
const pivot = freeze({ x: 4, y: -3 });

function scale(elements, selected, origin, factor) {
  const result = previewSelectionScale(elements, selected, origin, factor);
  assert.equal(result.supported, true, result.reason);
  return result.scene;
}

function refused(elements, selected = ids, origin = pivot, factor = 2) {
  const snapshot = structuredClone([elements, selected, origin]);
  const result = previewSelectionScale(elements, selected, origin, factor);
  assert.equal(result.supported, false);
  assert.ok(result.reason);
  assert.deepEqual(Object.keys(result).sort(), ['reason', 'supported']);
  assert.deepEqual([elements, selected, origin], snapshot);
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} differs from ${expected}`);
}

// Project a local corner or vertex independently of the preview.
function project(element, point) {
  const dx = point.x - element.width / 2;
  const dy = point.y - element.height / 2;
  const cos = Math.cos(element.angle);
  const sin = Math.sin(element.angle);
  return {
    x: element.x + element.width / 2 + cos * dx - sin * dy,
    y: element.y + element.height / 2 + sin * dx + cos * dy,
  };
}

test('one scene pivot scales frozen rotated members, their spacing and every local vertex', () => {
  const before = structuredClone(scene);
  const [rect, note, line] = scale(scene, ids, pivot, 2);
  assert.deepEqual(rect, { ...box, x: -28, y: 19, width: 40, height: 12 });
  assert.deepEqual(line, {
    ...path, x: 48, y: -15, width: 24, height: 20,
    points: [{ x: 0, y: 8 }, { x: 10, y: 20 }, { x: 24, y: 0 }],
  });
  assert.strictEqual(note, bystander);
  assert.deepEqual(scene, before);

  const pairs = [
    [project(box, { x: 20, y: 6 }), project(rect, { x: 40, y: 12 })],
    ...path.points.map((p, i) => [project(path, p), project(line, line.points[i])]),
  ];
  for (const [start, end] of pairs) {
    near(end.x - pivot.x, 2 * (start.x - pivot.x));
    near(end.y - pivot.y, 2 * (start.y - pivot.y));
  }
});

test('fractional scale followed by its inverse restores geometry within tolerance', () => {
  const factor = 0.37;
  const smaller = scale(scene, ids, pivot, factor);
  near(smaller[2].x + smaller[2].width / 2 - (smaller[0].x + smaller[0].width / 2), 34 * factor);
  const restored = scale(smaller, ids, pivot, 1 / factor);
  for (const i of [0, 2]) {
    for (const field of ['x', 'y', 'width', 'height', 'angle']) near(restored[i][field], scene[i][field]);
  }
  path.points.forEach((p, i) => {
    near(restored[2].points[i].x, p.x);
    near(restored[2].points[i].y, p.y);
  });
});

test('a pivot at the box center stays fixed and a distant identity pivot loses no precision', () => {
  const center = { x: -2, y: 11 };
  const [rect] = scale(scene, ids, center, 3);
  assert.equal(rect.x + rect.width / 2, center.x);
  assert.equal(rect.y + rect.height / 2, center.y);
  assert.deepEqual(scale(scene, ids, { x: 1e30, y: -1e30 }, 1), scene);
  refused(scene, ['box'], pivot, 1);
});

test('unbound straight arrows retain decoration, tuple points and a zero extent', () => {
  const arrow = {
    ...path, type: 'arrow', height: 0, points: [[0, 0], [12, 0]], endArrowhead: 'triangle',
  };
  const [result] = scale([arrow], ['path'], pivot, 0.5);
  assert.deepEqual(result, { ...arrow, x: 15, y: -6, width: 6, points: [[0, 0], [6, 0]] });
});

test('ellipse and diamond centers follow the pivot even across opposite extreme coordinates', () => {
  const max = Number.MAX_VALUE;
  for (const type of ['ellipse', 'diamond']) {
    const shape = { ...box, type, x: -max };
    const [scaled] = scale([shape], ['box'], { x: max, y: 0 }, 0.5);
    assert.deepEqual(scaled, { ...shape, x: 0, y: 4, width: 10, height: 3 });
  }
});

test('selection and scene identities must be unique, present and live', () => {
  for (const selected of [[], [...ids, 'missing'], [...ids, 'box'], [...ids, null], Array(2)]) {
    refused(scene, selected);
  }
  refused([...scene, path]);
  refused([box, { ...path, isDeleted: true }]);
  refused([box, null, path]);
});

test('every touched group must include all live members, even across nested groups', () => {
  refused(scene, ['box']);
  refused(scene, ['path']);
  const other = { ...bystander, groupIds: ['inner'] };
  refused([other, box, path]);
  const deleted = { ...other, isDeleted: true };
  assert.strictEqual(scale([box, path, deleted], ids, pivot, 2)[2], deleted);
  for (const groupIds of ['outer', [null], ['outer', 'outer'], Array(2)]) {
    refused([box, { ...path, groupIds }]);
  }
});

test('a locked, bound or unsupported member refuses the entire preview', () => {
  for (const change of [
    { locked: true }, { type: 'text' }, { type: 'image' }, { type: 'freedraw' },
    { type: 'arrow', elbowed: true }, { startBinding: { elementId: 'box' } },
    { endBinding: { elementId: 'box' } }, { containerId: 'box' },
  ]) refused([box, { ...path, ...change }]);
  refused([{ ...box, boundTextId: 'note' }, bystander, path]);
  refused([{ ...box, boundElements: [{ id: 'other', type: 'arrow' }] }, path]);
  refused([box, path, { id: 'other', type: 'arrow', startBinding: { elementId: 'box' } }]);
});

test('only finite pivots and strictly positive finite numbers are accepted', () => {
  for (const factor of [0, -1, NaN, Infinity, '2', null]) refused(scene, ids, pivot, factor);
  for (const origin of [null, {}, { x: Infinity, y: 2 }, { x: 1, y: NaN }]) refused(scene, ids, origin);
});

test('malformed boxes, sparse paths and invalid local samples fail without partial edits', () => {
  for (const change of [
    { x: Infinity }, { angle: NaN }, { height: -1 }, { width: '12' },
    { points: undefined }, { points: [{}] }, { points: Array(3) },
    { points: [[0, 0], [1, 2, 3]] }, { points: [{ x: 0, y: 0 }, { x: 1, y: Infinity }] },
  ]) refused([box, { ...path, ...change }]);
});

test('overflow in the last origin, dimension, local point or projected vertex is atomic', () => {
  const max = Number.MAX_VALUE;
  for (const change of [
    { x: max }, { width: max }, { points: [[0, 0], [0, max]] },
    { angle: 0, x: max * 0.4, width: max * 0.2, points: [[0, 0], [max * 0.2, 10]] },
  ]) refused([box, { ...path, ...change }]);
});

test('a finite center with an overflowing rotated corner refuses the whole selection', () => {
  const max = Number.MAX_VALUE;
  const wide = { ...box, x: 0.34 * max, width: 0.14 * max, height: 0.14 * max, angle: Math.PI / 4 };
  refused([path, wide]);
});

test('fixture bounds reject excessive work before scaling', () => {
  const members = Array.from({ length: 101 }, (_, i) => ({ ...box, groupIds: [], id: String(i) }));
  const selected = members.map((member) => member.id);
  assert.equal(scale(members, selected.slice(0, 100), pivot, 2).length, members.length);
  refused(members, selected);
  const extra = Array.from({ length: 9999 }, (_, i) => ({ id: String(i) }));
  assert.equal(scale([box, ...extra], ['box'], pivot, 2).length, 10000);
  refused([box, path, ...extra]);
  refused([box, { ...path, points: Array(1025).fill({ x: 0, y: 0 }) }]);
  refused([box, { ...path, groupIds: Array.from({ length: 17 }, (_, i) => String(i)) }]);
});
