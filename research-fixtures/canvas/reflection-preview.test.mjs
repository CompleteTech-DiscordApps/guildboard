import assert from 'node:assert/strict';
import test from 'node:test';
import { previewSelectionReflection } from './reflection-preview.mjs';

const bounds = { x: -20, y: 15, width: 300, height: 180 };
const close = (actual, expected, tolerance = 1e-10) => assert.ok(Math.abs(actual - expected) <= tolerance,
  `${actual} is not within ${tolerance} of ${expected}`);
const shape = (overrides = {}) => ({
  id: 'shape-1', type: 'rectangle', x: 7, y: 31, width: 80, height: 35,
  angle: 0.37, index: 'a0', groupIds: ['group-a'], ...overrides,
});

test('reflects offset rotated shapes around the supplied world center and keeps identity metadata', () => {
  const input = shape();
  const result = previewSelectionReflection([input], 'horizontal', bounds);
  assert.equal(result.supported, true);
  assert.equal(result.elements[0].x, 2 * (bounds.x + bounds.width / 2) - (input.x + input.width));
  assert.equal(result.elements[0].y, input.y);
  close(result.elements[0].angle, Math.PI - input.angle);
  assert.equal(result.elements[0].id, input.id);
  assert.equal(result.elements[0].index, input.index);
  assert.deepEqual(result.elements[0].groupIds, input.groupIds);
  assert.notEqual(result.elements[0], input);
  assert.deepEqual(input, shape());
});

test('reflects uneven multi-selections as a unit without recentering individual members', () => {
  const members = [
    shape({ id: 'wide', x: -17, y: 24, width: 112, height: 18 }),
    shape({ id: 'small', x: 193, y: 133, width: 9, height: 61, angle: -0.2, groupIds: ['group-b'] }),
  ];
  const result = previewSelectionReflection(members, 'vertical', { x: -30, y: 10, width: 270, height: 240 });
  assert.equal(result.supported, true);
  assert.equal(result.elements[0].x, members[0].x);
  assert.equal(result.elements[0].y, 2 * 130 - (members[0].y + members[0].height));
  assert.equal(result.elements[1].x, members[1].x);
  assert.equal(result.elements[1].y, 2 * 130 - (members[1].y + members[1].height));
  close(result.elements[1].angle, -members[1].angle);
  assert.deepEqual(result.elements.map((element) => element.id), ['wide', 'small']);
  assert.deepEqual(result.elements.map((element) => element.groupIds), [['group-a'], ['group-b']]);
});

test('reflects unbound path points in place without changing point order or coincident points', () => {
  const input = {
    id: 'path-a', type: 'freedraw', x: 12, y: 42, width: 24, height: 10,
    points: [{ x: 0, y: 0, pressure: 0.2 }, { x: 12, y: 5, pressure: 0.8 }, { x: 12, y: 5, pressure: 1 }],
    index: 'b3', groupIds: ['ink-group'],
  };
  const result = previewSelectionReflection([input], 'horizontal', { x: 0, y: 0, width: 100, height: 100 });
  assert.equal(result.supported, true);
  assert.deepEqual(result.elements[0].points, [
    { x: 24, y: 0, pressure: 0.2 }, { x: 12, y: 5, pressure: 0.8 }, { x: 12, y: 5, pressure: 1 },
  ]);
  assert.equal(result.elements[0].index, 'b3');
  assert.deepEqual(result.elements[0].groupIds, ['ink-group']);
  assert.deepEqual(input.points, [
    { x: 0, y: 0, pressure: 0.2 }, { x: 12, y: 5, pressure: 0.8 }, { x: 12, y: 5, pressure: 1 },
  ]);
});

test('reflecting twice restores shape and unbound path geometry within tolerance', () => {
  const input = [
    shape({ x: 13.25, y: -40.5, width: 63.75, height: 22.125, angle: 1.2 }),
    { id: 'line-a', type: 'line', x: -5.5, y: 14, width: 20, height: 7,
      points: [{ x: 0, y: 0 }, { x: 20, y: 7 }], index: 'a1', groupIds: ['g'] },
  ];
  for (const axis of ['horizontal', 'vertical']) {
    const once = previewSelectionReflection(input, axis, { x: -100, y: -80, width: 350, height: 210 });
    const twice = previewSelectionReflection(once.elements, axis, { x: -100, y: -80, width: 350, height: 210 });
    assert.equal(once.supported, true);
    assert.equal(twice.supported, true);
    for (let i = 0; i < input.length; i += 1) {
      for (const key of ['x', 'y', 'width', 'height']) close(twice.elements[i][key], input[i][key]);
      if (Object.hasOwn(input[i], 'angle')) close(twice.elements[i].angle, input[i].angle);
      assert.deepEqual(twice.elements[i].points, input[i].points);
    }
  }
});

test('declines mirrored text, attached endpoints, and incomplete relationships atomically', () => {
  const good = shape({ id: 'good' });
  for (const [bad, reason] of [
    [{ id: 'text', type: 'text', x: 0, y: 0, width: 20, height: 10 }, 'mirrored-text-unsupported'],
    [{ ...shape(), startBinding: { elementId: 'target' } }, 'attached-endpoint-unsupported'],
    [{ ...shape(), containerId: 'missing-container' }, 'incomplete-relationship-unsupported'],
    [{ ...shape(), boundElements: [{ id: 'missing-text', type: 'text' }] }, 'incomplete-relationship-unsupported'],
  ]) {
    const originalGood = structuredClone(good);
    const originalBad = structuredClone(bad);
    const result = previewSelectionReflection([good, bad], 'horizontal', bounds);
    assert.deepEqual(result, { supported: false, reason, index: 1 });
    assert.deepEqual(good, originalGood);
    assert.deepEqual(bad, originalBad);
  }
});

test('declines a single unsupported member and never returns a partial preview', () => {
  const input = [shape(), { ...shape({ id: 'unknown' }), type: 'image' }];
  const snapshot = structuredClone(input);
  assert.deepEqual(previewSelectionReflection(input, 'vertical', bounds), {
    supported: false, reason: 'element-type-unsupported', index: 1,
  });
  assert.deepEqual(input, snapshot);
});

test('declines nonfinite coordinates and arithmetic overflow without modifying inputs', () => {
  for (const element of [
    shape({ x: Infinity }),
    shape({ y: NaN }),
    shape({ width: Number.MAX_VALUE }),
  ]) {
    const snapshot = structuredClone(element);
    const result = previewSelectionReflection([element], 'horizontal', {
      x: -Number.MAX_VALUE, y: 0, width: Number.MAX_VALUE, height: 1,
    });
    assert.equal(result.supported, false);
    assert.deepEqual(element, snapshot);
  }
});

test('declines invalid bounds, malformed points, and unsupported path rotation', () => {
  assert.equal(previewSelectionReflection([shape()], 'horizontal', { x: 0, y: 0, width: Infinity, height: 1 }).reason,
    'invalid-world-bounds');
  assert.equal(previewSelectionReflection([{ ...shape({ angle: 0 }), type: 'freedraw', points: [{ x: NaN, y: 0 }] }], 'horizontal', bounds).reason,
    'invalid-path-points');
  assert.equal(previewSelectionReflection([{ ...shape(), type: 'line', points: [{ x: 0, y: 0 }, { x: 2, y: 3 }] }], 'horizontal', bounds).reason,
    'rotated-path-unsupported');
});
