import assert from 'node:assert/strict';
import test from 'node:test';
import { previewPathReversal } from './path-reversal.mjs';
import { previewPathVertexEdit } from './path-anchors.mjs';

function path(overrides = {}) {
  return {
    id: 'path-a', type: 'arrow', x: 10, y: 20, width: 20, height: 10, angle: 0,
    points: [{ x: 0, y: 0 }, { x: 20, y: 10 }],
    startBinding: null, endBinding: null,
    startArrowhead: 'triangle', endArrowhead: 'dot', customData: { retained: true },
    ...overrides,
  };
}

// Deliberately independent projection: reconstruct scene-space coordinates from
// the serialized origin, extents, angle, and relative points.
function sceneVertices(element) {
  const pivotX = element.x + element.width / 2;
  const pivotY = element.y + element.height / 2;
  const cosine = Math.cos(element.angle);
  const sine = Math.sin(element.angle);
  return element.points.map(({ x, y }) => {
    const dx = element.x + x - pivotX;
    const dy = element.y + y - pivotY;
    return {
      x: pivotX + cosine * dx - sine * dy,
      y: pivotY + sine * dx + cosine * dy,
    };
  });
}

function closePoints(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((point, index) => {
    assert.ok(Math.abs(point.x - expected[index].x) < 1e-9, `x at ${index}`);
    assert.ok(Math.abs(point.y - expected[index].y) < 1e-9, `y at ${index}`);
  });
}

test('reverses scene vertices and endpoint decorations on an offset rotated path', () => {
  const original = path({
    angle: Math.PI / 3,
    width: 30,
    height: 18,
    points: [{ x: 0, y: 4 }, { x: 13, y: 18 }, { x: 30, y: 0 }],
  });
  const before = sceneVertices(original);
  const snapshot = structuredClone(original);
  const result = previewPathReversal(original);

  assert.equal(result.supported, true);
  closePoints(sceneVertices(result.element), [...before].reverse());
  assert.deepEqual(result.element.points, [...original.points].reverse());
  assert.equal(result.element.startArrowhead, original.endArrowhead);
  assert.equal(result.element.endArrowhead, original.startArrowhead);
  assert.deepEqual(original, snapshot);
  assert.notEqual(result.element, original);
  assert.notEqual(result.element.points, original.points);
  assert.notEqual(result.element.customData, original.customData);
});

test('preserves repeated vertices and reversing twice restores geometry and decoration', () => {
  const original = path({
    x: -15, y: 7, width: 12, height: 6, angle: -Math.PI / 4,
    points: [{ x: 0, y: 2 }, { x: 5, y: 6 }, { x: 5, y: 6 }, { x: 12, y: 0 }],
  });
  const before = sceneVertices(original);
  const once = previewPathReversal(original);
  assert.equal(once.supported, true);
  closePoints(sceneVertices(once.element), [...before].reverse());
  const twice = previewPathReversal(once.element);
  assert.equal(twice.supported, true);
  assert.deepEqual(twice.element, original);
});

test('reverses line endpoints too and handles omitted decorations', () => {
  const original = path({
    type: 'line',
    points: [{ x: 0, y: 10 }, { x: 8, y: 3 }, { x: 20, y: 0 }],
    startArrowhead: undefined,
    endArrowhead: 'diamond',
  });
  const before = sceneVertices(original);
  const result = previewPathReversal(original);
  assert.equal(result.supported, true);
  closePoints(sceneVertices(result.element), [...before].reverse());
  assert.equal(result.element.startArrowhead, 'diamond');
  assert.equal(result.element.endArrowhead, undefined);
});

test('detaches mutable decorations and refuses sparse, invalid-option, and overflowing inputs safely', () => {
  const original = path({
    startArrowhead: { kind: 'start', data: { marker: ['a'] } },
    endArrowhead: { kind: 'end', data: { marker: ['b'] } },
  });
  const snapshot = structuredClone(original);
  const result = previewPathReversal(original);
  assert.equal(result.supported, true);
  assert.notEqual(result.element.startArrowhead, original.endArrowhead);
  assert.notEqual(result.element.startArrowhead.data, original.endArrowhead.data);
  result.element.startArrowhead.data.marker.push('preview');
  assert.deepEqual(original, snapshot);

  const sparse = path({ points: new Array(2) });
  const sparseSnapshot = structuredClone(sparse);
  assert.doesNotThrow(() => {
    assert.deepEqual(previewPathReversal(sparse), { supported: false, reason: 'invalid-geometry' });
  });
  assert.deepEqual(sparse, sparseSnapshot);

  for (const options of [null, [], 42]) {
    assert.doesNotThrow(() => {
      assert.deepEqual(previewPathReversal(path(), options), { supported: false, reason: 'invalid-options' });
    });
  }

  const overflowing = path({
    x: Number.MAX_VALUE,
    width: Number.MAX_VALUE,
    points: [{ x: 0, y: 0 }, { x: Number.MAX_VALUE, y: 10 }],
  });
  const overflowingSnapshot = structuredClone(overflowing);
  assert.doesNotThrow(() => {
    assert.deepEqual(previewPathReversal(overflowing), { supported: false, reason: 'invalid-geometry' });
  });
  assert.deepEqual(overflowing, overflowingSnapshot);
});

test('edited rotated arrows keep intended world vertices through two reversals', () => {
  const original = path({
    x: -8, y: 13, width: 18, height: 12, angle: Math.PI / 5,
    points: [{ x: 0, y: 0 }, { x: 8, y: 12 }, { x: 18, y: 4 }],
  });
  const snapshot = structuredClone(original);
  const initialWorld = sceneVertices(original);
  const editedWorld = [initialWorld[0], { x: -4.25, y: 32.5 }, initialWorld[2]];
  const edited = previewPathVertexEdit(original, { kind: 'move', index: 1, point: editedWorld[1] });
  assert.equal(edited.supported, true);
  closePoints(sceneVertices(edited.element), editedWorld);

  const once = previewPathReversal(edited.element);
  assert.equal(once.supported, true);
  closePoints(sceneVertices(once.element), [...editedWorld].reverse());
  const twice = previewPathReversal(once.element);
  assert.equal(twice.supported, true);
  closePoints(sceneVertices(twice.element), editedWorld);
  assert.equal(twice.element.angle, original.angle);
  assert.equal(twice.element.startArrowhead, original.startArrowhead);
  assert.equal(twice.element.endArrowhead, original.endArrowhead);
  assert.deepEqual(original, snapshot);
});

test('insert and removal preserve repeated and flat-segment scene vertices on reversal', () => {
  const original = path({
    x: 6, y: -11, width: 16, height: 0, angle: -Math.PI / 6,
    points: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 0 }, { x: 16, y: 0 }],
  });
  const snapshot = structuredClone(original);
  const initialWorld = sceneVertices(original);
  const insertedWorldPoint = { x: 13.75, y: -2.5 };
  const insertedExpected = [initialWorld[0], initialWorld[1], insertedWorldPoint, initialWorld[2], initialWorld[3]];
  const inserted = previewPathVertexEdit(original, {
    kind: 'insert', index: 2, point: insertedWorldPoint,
  });
  assert.equal(inserted.supported, true);
  closePoints(sceneVertices(inserted.element), insertedExpected);
  const insertedOnce = previewPathReversal(inserted.element);
  assert.equal(insertedOnce.supported, true);
  closePoints(sceneVertices(insertedOnce.element), [...insertedExpected].reverse());
  const insertedTwice = previewPathReversal(insertedOnce.element);
  assert.equal(insertedTwice.supported, true);
  closePoints(sceneVertices(insertedTwice.element), insertedExpected);

  const removedExpected = [initialWorld[0], initialWorld[2], initialWorld[3]];
  const removed = previewPathVertexEdit(original, { kind: 'remove', index: 1 });
  assert.equal(removed.supported, true);
  closePoints(sceneVertices(removed.element), removedExpected);
  const removedOnce = previewPathReversal(removed.element);
  assert.equal(removedOnce.supported, true);
  closePoints(sceneVertices(removedOnce.element), [...removedExpected].reverse());
  const removedTwice = previewPathReversal(removedOnce.element);
  assert.equal(removedTwice.supported, true);
  closePoints(sceneVertices(removedTwice.element), removedExpected);
  assert.deepEqual(original, snapshot);
});

test('refuses bound, unsupported, malformed, inconsistent, and over-budget paths', () => {
  const expectReason = (element, reason, options) => {
    assert.deepEqual(previewPathReversal(element, options), { supported: false, reason });
  };
  expectReason(path({ startBinding: { elementId: 'shape-a' } }), 'bindings-unsupported');
  expectReason(path({ type: 'freedraw' }), 'path-type-unsupported');
  expectReason(path({ points: [{ x: 0, y: 0 }] }), 'too-few-points');
  expectReason(path({ angle: Infinity }), 'invalid-geometry');
  expectReason(path({ points: [{ x: 0, y: 0 }, { x: 21, y: 10 }] }), 'inconsistent-geometry');
  expectReason(path({ points: [{ x: 0, y: 0 }, { x: NaN, y: 10 }] }), 'invalid-geometry');
  expectReason(path({ points: Array.from({ length: 4 }, (_, i) => ({ x: i, y: i })) }),
    'point-limit-exceeded', { maxPoints: 3 });
  expectReason(path(), 'invalid-point-limit', { maxPoints: 1 });
  assert.deepEqual(previewPathReversal(path(), null), { supported: false, reason: 'invalid-options' });
});
