import assert from 'node:assert/strict';
import test from 'node:test';
import { previewPathLabelPlacement } from './path-label-placement.mjs';

function path(overrides = {}) {
  return {
    id: 'path-a', type: 'line', x: 10, y: 20, width: 40, height: 10, angle: 0,
    points: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 10 }],
    startBinding: null, endBinding: null, customData: { retained: true },
    ...overrides,
  };
}

function scenePoint(element, point) {
  const pivot = { x: element.x + element.width / 2, y: element.y + element.height / 2 };
  const c = Math.cos(element.angle);
  const s = Math.sin(element.angle);
  const dx = element.x + point.x - pivot.x;
  const dy = element.y + point.y - pivot.y;
  return { x: pivot.x + c * dx - s * dy, y: pivot.y + s * dx + c * dy };
}

function closePoint(actual, expected, message = '') {
  assert.ok(Math.abs(actual.x - expected.x) < 1e-9, `${message} x: ${actual.x} != ${expected.x}`);
  assert.ok(Math.abs(actual.y - expected.y) < 1e-9, `${message} y: ${actual.y} != ${expected.y}`);
}

function place(element, fraction, offset = 0, labelWidth = 8, labelHeight = 4) {
  return previewPathLabelPlacement(element, { fraction, offset, labelWidth, labelHeight });
}

test('fraction measures distance across uneven segments, not point index', () => {
  const result = place(path(), 0.5);
  assert.equal(result.supported, true);
  assert.equal(result.totalLength, 40);
  closePoint(result.anchor, { x: 30, y: 20 });
  closePoint(result.tangent, { x: 1, y: 0 });
});

test('placement applies signed normal offset and returns measured corners in scene coordinates', () => {
  const result = place(path(), 0.25, 5, 8, 4);
  assert.equal(result.supported, true);
  closePoint(result.anchor, { x: 20, y: 25 });
  assert.equal(result.corners.length, 4);
  for (const corner of result.corners) {
    assert.ok(Math.abs(Math.hypot(corner.x - result.anchor.x, corner.y - result.anchor.y) - Math.sqrt(20)) < 1e-9);
  }
  closePoint(result.corners[0], { x: 16, y: 23 });
});

test('translates and rotates path geometry using the path origin and angle', () => {
  const element = path({ x: -12, y: 7, angle: Math.PI / 2 });
  const result = place(element, 0.5);
  assert.equal(result.supported, true);
  closePoint(result.anchor, scenePoint(element, { x: 20, y: 0 }));
  closePoint(result.tangent, { x: 0, y: 1 });
});

test('places both endpoints and chooses the outgoing segment at an exact bend', () => {
  const start = place(path(), 0);
  const end = place(path(), 1);
  const bend = place(path(), 0.75);
  assert.equal(start.supported, true);
  assert.equal(end.supported, true);
  assert.equal(bend.supported, true);
  closePoint(start.anchor, { x: 10, y: 20 });
  closePoint(end.anchor, { x: 40, y: 30 });
  closePoint(bend.anchor, { x: 40, y: 20 });
  closePoint(bend.tangent, { x: 0, y: 1 });
});

test('chooses the outgoing segment at a rotated exact bend with a signed offset', () => {
  const element = path({ angle: 0.3 });
  const bend = place(element, 0.75, 5);
  const rotatedBend = scenePoint(element, { x: 30, y: 0 });
  const sine = Math.sin(element.angle);
  const cosine = Math.cos(element.angle);
  assert.equal(bend.supported, true);
  closePoint(bend.tangent, { x: -sine, y: cosine });
  closePoint(bend.anchor, {
    x: rotatedBend.x - cosine * 5,
    y: rotatedBend.y - sine * 5,
  });
});

test('skips repeated interior points and rejects a path with no measurable length', () => {
  const repeated = path({
    points: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 10 }],
  });
  const result = place(repeated, 0.5);
  assert.equal(result.supported, true);
  closePoint(result.anchor, { x: 30, y: 20 });
  assert.deepEqual(place(path({ points: [{ x: 0, y: 0 }, { x: 0, y: 0 }] }), 0.5), {
    supported: false, reason: 'degenerate-path',
  });
});

test('reversing the point order reverses tangent and signed normal orientation', () => {
  const original = path({ width: 30, height: 0, points: [{ x: 0, y: 0 }, { x: 30, y: 0 }] });
  const reversed = path({ width: 30, height: 0, points: [{ x: 30, y: 0 }, { x: 0, y: 0 }] });
  const forward = place(original, 0.5, 3);
  const backward = place(reversed, 0.5, 3);
  assert.equal(forward.supported, true);
  assert.equal(backward.supported, true);
  closePoint(forward.anchor, { x: 25, y: 23 });
  closePoint(backward.anchor, { x: 25, y: 17 });
  closePoint(forward.tangent, { x: 1, y: 0 });
  closePoint(backward.tangent, { x: -1, y: 0 });
});

test('refuses attached connectors and invalid fractions or measurements without mutation', () => {
  const element = path({ type: 'arrow', endBinding: { elementId: 'shape-b' } });
  const snapshot = structuredClone(element);
  assert.deepEqual(place(element, 0.5), { supported: false, reason: 'bindings-unsupported' });
  assert.deepEqual(place(path(), -0.1), { supported: false, reason: 'fraction-out-of-range' });
  assert.deepEqual(place(path(), 1.1), { supported: false, reason: 'fraction-out-of-range' });
  assert.deepEqual(place(path(), 0.5, 0, Infinity, 4), {
    supported: false, reason: 'invalid-placement',
  });
  assert.deepEqual(element, snapshot);
});

test('refuses finite measurements whose projected label corners overflow', () => {
  assert.deepEqual(place(path(), 0.5, Number.MAX_VALUE, 8, Number.MAX_VALUE), {
    supported: false, reason: 'placement-overflow',
  });
});
