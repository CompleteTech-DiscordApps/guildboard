import assert from 'node:assert/strict';
import test from 'node:test';
import { previewGroupPivotRotation } from './scene-group-pivot-rotation.mjs';

const capture = [
  { id: 'behind', type: 'rectangle', x: -14, y: 6, width: 8, height: 4, angle: -0.3, index: 'a0' },
  { id: 'front', type: 'rectangle', x: 5, y: -11, width: 6, height: 10, angle: 0.7, index: 'a2' },
  { id: 'middle', type: 'rectangle', x: -3, y: -4, width: 3, height: 7, angle: 1.1, index: 'a1' },
];
const ids = ['front', 'middle', 'behind'];

function corners(element) {
  const centerX = element.x + element.width / 2;
  const centerY = element.y + element.height / 2;
  const cosine = Math.cos(element.angle);
  const sine = Math.sin(element.angle);
  return [
    [-element.width / 2, -element.height / 2],
    [element.width / 2, -element.height / 2],
    [element.width / 2, element.height / 2],
    [-element.width / 2, element.height / 2],
  ].map(([x, y]) => [centerX + cosine * x - sine * y, centerY + sine * x + cosine * y]);
}

// Independent geometric oracle: rotate the captured corners directly around the pivot.
function rotateCorners(element, pivot, radians) {
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  return corners(element).map(([x, y]) => {
    const dx = x - pivot.x;
    const dy = y - pivot.y;
    return [pivot.x + cosine * dx - sine * dy, pivot.y + sine * dx + cosine * dy];
  });
}

function assertCornersClose(actual, expected, tolerance = 1e-9) {
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < actual.length; i++) {
    assert.ok(Math.abs(actual[i][0] - expected[i][0]) < tolerance,
      `corner ${i} x: ${actual[i][0]} vs ${expected[i][0]}`);
    assert.ok(Math.abs(actual[i][1] - expected[i][1]) < tolerance,
      `corner ${i} y: ${actual[i][1]} vs ${expected[i][1]}`);
  }
}

function byId(elements) {
  return new Map(elements.map((element) => [element.id, element]));
}

test('off-center quarter turn rotates mixed-angle rectangles as rigid members and keeps capture layer order', () => {
  const pivot = { x: 2.5, y: -1.25 };
  const delta = Math.PI / 2;
  const result = previewGroupPivotRotation({ capture, memberIds: ids, pivot, rotationRadians: delta });

  assert.equal(result.supported, true);
  assert.deepEqual(result.elements.map((element) => element.id), ['behind', 'front', 'middle']);
  const actualById = byId(result.elements);
  for (const original of capture) {
    const actual = actualById.get(original.id);
    assert.equal(actual.index, original.index);
    assert.equal(actual.width, original.width);
    assert.equal(actual.height, original.height);
    assert.equal(actual.angle, original.angle + delta);
    assert.notEqual(actual, original);
    assertCornersClose(corners(actual), rotateCorners(original, pivot, delta));
  }
});

test('negative coordinates and inverse rotations return each corner to its captured location', () => {
  const pivot = { x: -20, y: 13 };
  const delta = -0.83;
  const forward = previewGroupPivotRotation({ capture, memberIds: ids, pivot, rotationRadians: delta });
  assert.equal(forward.supported, true);
  const inverseCapture = forward.elements;
  const inverse = previewGroupPivotRotation({ capture: inverseCapture,
    memberIds: inverseCapture.map((element) => element.id), pivot, rotationRadians: -delta });
  assert.equal(inverse.supported, true);
  const inverseById = byId(inverse.elements);
  for (const original of capture) assertCornersClose(corners(inverseById.get(original.id)), corners(original));
});

test('each pointer update is recomputed from the immutable initial capture', () => {
  const inputCapture = structuredClone(capture);
  const before = structuredClone(inputCapture);
  const first = previewGroupPivotRotation({ capture: inputCapture, memberIds: ids,
    pivot: { x: 50, y: -30 }, rotationRadians: Math.PI / 7 });
  const second = previewGroupPivotRotation({ capture: inputCapture, memberIds: ids,
    pivot: { x: 50, y: -30 }, rotationRadians: Math.PI / 3 });
  const repeat = previewGroupPivotRotation({ capture: inputCapture, memberIds: ids,
    pivot: { x: 50, y: -30 }, rotationRadians: Math.PI / 3 });

  assert.equal(first.supported, true);
  assert.equal(second.supported, true);
  assert.deepEqual(second, repeat);
  assert.deepEqual(inputCapture, before);
  for (const element of second.elements) {
    assertCornersClose(corners(element), rotateCorners(before.find((item) => item.id === element.id),
      { x: 50, y: -30 }, Math.PI / 3));
  }
});

test('selection errors and attachments reject the whole preview without partial elements', () => {
  const base = { capture, pivot: { x: 0, y: 0 }, rotationRadians: 1 };
  assert.deepEqual(previewGroupPivotRotation({ ...base, memberIds: ['missing'] }),
    { supported: false, reason: 'missing-member' });
  assert.deepEqual(previewGroupPivotRotation({ ...base, memberIds: ['front', 'front'] }),
    { supported: false, reason: 'invalid-members' });

  for (const attachment of [
    { boundElements: [{ id: 'arrow', type: 'arrow' }] },
    { startBinding: { elementId: 'target' } },
    { containerId: 'text' },
    { attachments: [{ id: 'connector' }] },
  ]) {
    const attachedCapture = [{ ...capture[0], ...attachment }];
    const result = previewGroupPivotRotation({ capture: attachedCapture, memberIds: ['behind'],
      pivot: base.pivot, rotationRadians: base.rotationRadians });
    assert.deepEqual(result, { supported: false, reason: 'unsupported-attachment' });
  }
});

test('nonfinite inputs and overflow reject the entire preview', () => {
  assert.deepEqual(previewGroupPivotRotation({ capture, memberIds: ids,
    pivot: { x: 0, y: 0 }, rotationRadians: Infinity }),
  { supported: false, reason: 'invalid-rotation' });
  const huge = [{ id: 'huge', type: 'rectangle', x: Number.MAX_VALUE, y: 0,
    width: Number.MAX_VALUE, height: 1, angle: 0 }];
  assert.deepEqual(previewGroupPivotRotation({ capture: huge, memberIds: ['huge'],
    pivot: { x: -Number.MAX_VALUE, y: 0 }, rotationRadians: Math.PI }),
  { supported: false, reason: 'nonfinite-result' });
});
