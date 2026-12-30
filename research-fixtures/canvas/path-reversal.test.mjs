import assert from 'node:assert/strict';
import test from 'node:test';
import { previewPathReversal } from './path-reversal.mjs';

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
