import assert from 'node:assert/strict';
import test from 'node:test';
import { previewSelectionRotation } from './rotation-preview.mjs';

const idA = '12345678-1234-1234-1234-123456789abc';
const idB = '12345678-1234-1234-1234-123456789abd';
const idC = '12345678-1234-1234-1234-123456789abe';
const base = {
  schemaVersion: 1,
  elementRevision: '7',
  type: 'rectangle',
  x: 0,
  y: 0,
  width: 10,
  height: 20,
  angle: 0,
  strokeColor: '#123456',
  backgroundColor: 'transparent',
  strokeWidth: 2,
  opacity: 80,
  index: 'a0',
  groupIds: [idC],
  isDeleted: false,
  link: null,
  locked: false,
  boundTextId: null,
};
const rect = (overrides = {}) => ({ id: idA, ...base, ...overrides });
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-10, message ?? `${actual} differs from ${expected}`);

test('quarter turn rotates the element center around the supplied pivot', () => {
  const scene = [rect({ x: 10, y: 20, width: 4, height: 2 })];
  const result = previewSelectionRotation(scene, [idA], { x: 0, y: 0 }, Math.PI / 2);
  assert.equal(result.ok, true);
  close(result.elements[0].x, -23);
  close(result.elements[0].y, 11);
  close(result.elements[0].angle, Math.PI / 2);
});

test('off-center pivots are shared by all selected elements', () => {
  const scene = [
    rect({ x: 8, y: 3, width: 2, height: 2 }),
    rect({ id: idB, x: 18, y: 3, width: 2, height: 2, index: 'a1', groupIds: [] }),
  ];
  const result = previewSelectionRotation(scene, [idA, idB], { x: 10, y: 5 }, Math.PI / 2);
  assert.equal(result.ok, true);
  close(result.elements[0].x, 10);
  close(result.elements[0].y, 3);
  close(result.elements[1].x, 10);
  close(result.elements[1].y, 13);
});

test('already rotated paths retain local points while center and angle rotate once', () => {
  const path = {
    ...rect({ type: 'freedraw', x: 4, y: 6, width: 8, height: 4, angle: Math.PI / 3 }),
    points: [[0, 0], [3, 4], [-2, 5]],
  };
  const scene = [path];
  const result = previewSelectionRotation(scene, [idA], { x: 0, y: 0 }, Math.PI / 2);
  assert.equal(result.ok, true);
  close(result.elements[0].x, -12);
  close(result.elements[0].y, 6);
  close(result.elements[0].angle, (5 * Math.PI) / 6);
  assert.deepEqual(result.elements[0].points, path.points);
  assert.deepEqual(scene, [path]);
});

test('full turn preserves geometry and inverse turns return within numeric tolerance', () => {
  const scene = [rect({ x: 12.5, y: -8, width: 3, height: 7, angle: 1.2 })];
  const full = previewSelectionRotation(scene, [idA], { x: -2, y: 9 }, 2 * Math.PI);
  assert.equal(full.ok, true);
  close(full.elements[0].x, scene[0].x);
  close(full.elements[0].y, scene[0].y);
  close(full.elements[0].angle, scene[0].angle);

  const forward = previewSelectionRotation(scene, [idA], { x: 1.25, y: 3.5 }, 0.73);
  assert.equal(forward.ok, true);
  const inverse = previewSelectionRotation(forward.elements, [idA], { x: 1.25, y: 3.5 }, -0.73);
  assert.equal(inverse.ok, true);
  close(inverse.elements[0].x, scene[0].x);
  close(inverse.elements[0].y, scene[0].y);
  close(inverse.elements[0].angle, scene[0].angle);
});

test('preserves identity, styles, groups, bindings, points and revisions', () => {
  const text = {
    ...rect({ id: idB, type: 'text', x: 3, y: 4, width: 5, height: 2, containerId: idA, text: 'label' }),
  };
  const container = rect({ boundTextId: idB });
  const scene = [container, text];
  const result = previewSelectionRotation(scene, [idA, idB], { x: 0, y: 0 }, Math.PI / 4);
  assert.equal(result.ok, true);
  for (let i = 0; i < scene.length; i++) {
    for (const field of ['id', 'elementRevision', 'strokeColor', 'backgroundColor', 'strokeWidth', 'opacity', 'groupIds', 'boundTextId', 'containerId', 'text']) {
      assert.deepEqual(result.elements[i][field], scene[i][field], `${field} on ${scene[i].id}`);
    }
  }
});

test('rejects selecting only one member of a bound pair without returning a partial preview', () => {
  const scene = [rect({ boundTextId: idB }), {
    ...rect({ id: idB, type: 'text', containerId: idA, text: 'label' }),
  }];
  const result = previewSelectionRotation(scene, [idA], { x: 0, y: 0 }, 0.5);
  assert.equal(result.ok, false);
  assert.deepEqual(result.elements, []);
});

test('rejects missing or deleted selected IDs and returns no partial preview', () => {
  const scene = [rect({ x: 3 }), rect({ id: idB, x: 12, isDeleted: true, groupIds: [], index: 'a1' })];
  for (const ids of [[idA, idC], [idA, idB]]) {
    const result = previewSelectionRotation(scene, ids, { x: 0, y: 0 }, 0.5);
    assert.equal(result.ok, false);
    assert.deepEqual(result.elements, []);
  }
});

test('rejects coordinate overflow and invalid complete candidate scenes without partial output', () => {
  const overflow = [rect({ x: 999_999, y: 999_999, width: 2, height: 2 })];
  const overflowResult = previewSelectionRotation(overflow, [idA], { x: -999_999, y: -999_999 }, Math.PI);
  assert.equal(overflowResult.ok, false);
  assert.deepEqual(overflowResult.elements, []);

  const invalid = [rect(), rect({ id: idA, x: 20, index: 'a1' })];
  const invalidResult = previewSelectionRotation(invalid, [idA], { x: 0, y: 0 }, 0.2);
  assert.equal(invalidResult.ok, false);
  assert.deepEqual(invalidResult.elements, []);
});
