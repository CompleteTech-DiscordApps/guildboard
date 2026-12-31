import assert from 'node:assert/strict';
import test from 'node:test';
import { previewPathCornerRounding } from './path-corner-rounding.mjs';

function path(points, overrides = {}) {
  return {
    type: 'line', startBinding: null, endBinding: null, points,
    ...overrides,
  };
}

function closePoint(actual, expected, epsilon = 1e-9) {
  assert.ok(Math.abs(actual.x - expected.x) <= epsilon, `x: ${actual.x} != ${expected.x}`);
  assert.ok(Math.abs(actual.y - expected.y) <= epsilon, `y: ${actual.y} != ${expected.y}`);
}

function closeVector(actual, expected, epsilon = 1e-9) {
  closePoint(actual, expected, epsilon);
}

function reversePreview(preview) {
  return {
    start: preview.segments.at(-1).to,
    segments: [...preview.segments].reverse().map((segment) => segment.type === 'line'
      ? { type: 'line', from: segment.to, to: segment.from }
      : { type: 'quadratic', from: segment.to, control: segment.control, to: segment.from }),
  };
}

function assertSameGeometry(actual, expected) {
  closePoint(actual.start, expected.start);
  assert.equal(actual.segments.length, expected.segments.length);
  actual.segments.forEach((segment, index) => {
    const other = expected.segments[index];
    assert.equal(segment.type, other.type);
    closePoint(segment.from, other.from);
    closePoint(segment.to, other.to);
    if (segment.type === 'quadratic') closePoint(segment.control, other.control);
  });
}

test('rounds a right angle with a tangent quadratic and preserves open endpoints', () => {
  const source = path([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]);
  const snapshot = structuredClone(source);
  const result = previewPathCornerRounding(source, 2);
  assert.equal(result.supported, true);
  assert.deepEqual(result.start, { x: 0, y: 0 });
  assert.deepEqual(result.segments.map(({ type }) => type), ['line', 'quadratic', 'line']);
  const [lead, curve, tail] = result.segments;
  closePoint(lead.to, { x: 8, y: 0 });
  closePoint(curve.control, { x: 10, y: 0 });
  closePoint(curve.to, { x: 10, y: 2 });
  closePoint(tail.to, { x: 10, y: 10 });
  closeVector({ x: curve.control.x - curve.from.x, y: curve.control.y - curve.from.y }, { x: 2, y: 0 });
  closeVector({ x: curve.to.x - curve.control.x, y: curve.to.y - curve.control.y }, { x: 0, y: 2 });
  closePoint(lead.to, curve.from);
  closePoint(curve.to, tail.from);
  assert.deepEqual(source, snapshot);
});

test('caps neighboring trims so a very short shared edge is never over-consumed', () => {
  const result = previewPathCornerRounding(path([
    { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 1 }, { x: 200, y: 1 },
  ]), 10);
  assert.equal(result.supported, true);
  const curves = result.segments.filter(({ type }) => type === 'quadratic');
  assert.equal(curves.length, 2);
  closePoint(curves[0].to, { x: 100, y: 0.5 });
  closePoint(curves[1].from, { x: 100, y: 0.5 });
  assert.ok(Math.hypot(curves[1].from.x - curves[0].to.x, curves[1].from.y - curves[0].to.y) <= 1);
});

test('handles duplicate points, straight-through vertices, and reversals as line joins', () => {
  const result = previewPathCornerRounding(path([
    { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 0 },
  ]), 0.75);
  assert.equal(result.supported, true);
  assert.equal(result.segments.some(({ type }) => type === 'quadratic'), false);
  assert.deepEqual(result.start, { x: 0, y: 0 });
  closePoint(result.segments.at(-1).to, { x: 1, y: 0 });
  assert.equal(result.segments.length, 3);
});

test('zero trim returns straight segments and very short edges remain finite', () => {
  const straight = previewPathCornerRounding(path([
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 },
  ]), 0);
  assert.equal(straight.supported, true);
  assert.deepEqual(straight.segments.map(({ type }) => type), ['line', 'line']);

  const short = previewPathCornerRounding(path([
    { x: 0, y: 0 }, { x: 1e-12, y: 0 }, { x: 1e-12, y: 1e-12 },
  ]), 1);
  assert.equal(short.supported, true);
  const curve = short.segments.find(({ type }) => type === 'quadratic');
  closePoint(curve.from, { x: 5e-13, y: 0 }, 1e-24);
  closePoint(curve.to, { x: 1e-12, y: 5e-13 }, 1e-24);
  assert.ok(short.segments.every((segment) => Object.values(segment).every((value) =>
    typeof value !== 'object' || (Number.isFinite(value.x) && Number.isFinite(value.y)))));
});

test('reversing the input reverses the rounded output geometry', () => {
  const points = [
    { x: -4, y: 3 }, { x: 5, y: 3 }, { x: 8, y: 8 }, { x: 12, y: 2 }, { x: 20, y: 2 },
  ];
  const forward = previewPathCornerRounding(path(points), 2.5);
  const backward = previewPathCornerRounding(path([...points].reverse()), 2.5);
  assert.equal(forward.supported, true);
  assert.equal(backward.supported, true);
  assertSameGeometry(backward, reversePreview(forward));
});

test('enforces the output point budget and refuses unsupported or non-finite inputs', () => {
  const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
  assert.deepEqual(previewPathCornerRounding(path(points), 2, { maxPoints: 4 }),
    { supported: false, reason: 'point-limit-exceeded' });
  assert.equal(previewPathCornerRounding(path(points), 2, { maxPoints: 5 }).pointCount, 5);
  assert.deepEqual(previewPathCornerRounding(path(points, { type: 'rectangle' }), 2),
    { supported: false, reason: 'path-type-unsupported' });
  assert.deepEqual(previewPathCornerRounding(path(points, { endBinding: { elementId: 'shape-a' } }), 2),
    { supported: false, reason: 'bindings-unsupported' });
  assert.deepEqual(previewPathCornerRounding(path(points), -1),
    { supported: false, reason: 'invalid-trim-distance' });
  assert.deepEqual(previewPathCornerRounding(path([{ x: 0, y: 0 }, { x: Infinity, y: 1 }]), 2),
    { supported: false, reason: 'invalid-geometry' });
  assert.deepEqual(previewPathCornerRounding(path([
    { x: -Number.MAX_VALUE, y: 0 }, { x: Number.MAX_VALUE, y: 0 },
  ]), 1), { supported: false, reason: 'invalid-geometry' });
  assert.deepEqual(previewPathCornerRounding(path([{ x: 1, y: 1 }, { x: 1, y: 1 }]), 1),
    { supported: false, reason: 'degenerate-path' });
});
