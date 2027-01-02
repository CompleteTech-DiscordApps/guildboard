import assert from 'node:assert/strict';
import test from 'node:test';
import { measureBezierExtents } from './curve-extrema.mjs';

function curve(fields = {}) {
  return {
    segments: [{ points: [{ x: 0, y: 0 }, { x: 1, y: 2 }, { x: 2, y: 0 }] }],
    pivot: { x: 0, y: 0 },
    translation: { x: 0, y: 0 },
    rotationRadians: 0,
    radius: 0,
    ...fields,
  };
}

function transform(point, input) {
  const dx = point.x - input.pivot.x;
  const dy = point.y - input.pivot.y;
  const c = Math.cos(input.rotationRadians);
  const s = Math.sin(input.rotationRadians);
  return {
    x: input.pivot.x + input.translation.x + c * dx - s * dy,
    y: input.pivot.y + input.translation.y + s * dx + c * dy,
  };
}

function evaluate(points, t) {
  const work = points.map(({ x, y }) => ({ x, y }));
  for (let level = work.length - 1; level > 0; level--) {
    for (let i = 0; i < level; i++) {
      work[i] = {
        x: work[i].x + (work[i + 1].x - work[i].x) * t,
        y: work[i].y + (work[i + 1].y - work[i].y) * t,
      };
    }
  }
  return work[0];
}

function denseBounds(input, samples = 4096) {
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const segment of input.segments) {
    const points = segment.points.map((point) => transform(point, input));
    for (let i = 0; i <= samples; i++) {
      const point = evaluate(points, i / samples);
      bounds.minX = Math.min(bounds.minX, point.x - input.radius);
      bounds.minY = Math.min(bounds.minY, point.y - input.radius);
      bounds.maxX = Math.max(bounds.maxX, point.x + input.radius);
      bounds.maxY = Math.max(bounds.maxY, point.y + input.radius);
    }
  }
  return bounds;
}

function assertBoundsClose(actual, expected, tolerance = 1e-12) {
  for (const key of Object.keys(expected)) {
    assert.ok(Math.abs(actual[key] - expected[key]) <= tolerance,
      `${key}: expected ${expected[key]}, got ${actual[key]}`);
  }
}

test('finds the analytic quadratic interior extremum and expands by round radius', () => {
  const result = measureBezierExtents(curve({ radius: 0.25 }));
  assert.equal(result.supported, true);
  assertBoundsClose(result.bounds, { minX: -0.25, minY: -0.25, maxX: 2.25, maxY: 1.25 });
});

test('finds cubic extrema independently on both axes', () => {
  const input = curve({ radius: 0.5, segments: [{ points: [
    { x: -2, y: 0 }, { x: -1, y: 3 }, { x: 1, y: 3 }, { x: 2, y: 0 },
  ] }] });
  assertBoundsClose(measureBezierExtents(input).bounds,
    { minX: -2.5, minY: -0.5, maxX: 2.5, maxY: 2.75 });
});

test('transforms controls before extrema and supports rotated curves', () => {
  const input = curve({
    segments: [{ points: [
      { x: -3, y: 2 }, { x: 1, y: 8 }, { x: 6, y: -1 }, { x: 9, y: 4 },
    ] }],
    pivot: { x: 2, y: -1 }, translation: { x: -7, y: 5 },
    rotationRadians: Math.PI / 3, radius: 0.75,
  });
  const result = measureBezierExtents(input);
  const dense = denseBounds(input);
  assert.equal(result.supported, true);
  assert.ok(result.bounds.minX <= dense.minX);
  assert.ok(result.bounds.minY <= dense.minY);
  assert.ok(result.bounds.maxX >= dense.maxX);
  assert.ok(result.bounds.maxY >= dense.maxY);
});

test('handles lines, coincident controls, and a nearly linear cubic derivative', () => {
  const line = curve({ segments: [{ points: [{ x: -4, y: 3 }, { x: 7, y: -2 }] }], radius: 2 });
  assertBoundsClose(measureBezierExtents(line).bounds,
    { minX: -6, minY: -4, maxX: 9, maxY: 5 });

  const point = curve({ segments: [{ points: Array.from({ length: 4 }, () => ({ x: 5, y: -8 })) }], radius: 1 });
  assertBoundsClose(measureBezierExtents(point).bounds,
    { minX: 4, minY: -9, maxX: 6, maxY: -7 });

  const nearLine = curve({ segments: [{ points: [
    { x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 + 2e-15 }, { x: 3, y: 3 },
  ] }] });
  const nearResult = measureBezierExtents(nearLine);
  const nearDense = denseBounds(nearLine);
  assert.ok(nearResult.bounds.minY <= nearDense.minY);
  assert.ok(nearResult.bounds.maxY >= nearDense.maxY);
});

test('bounds are unchanged when each path segment is reversed', () => {
  const segments = [
    { points: [{ x: 0, y: 0 }, { x: 1, y: 4 }, { x: 3, y: -1 }] },
    { points: [{ x: 3, y: -1 }, { x: 5, y: 2 }, { x: 7, y: 0 }, { x: 9, y: 3 }] },
  ];
  const input = curve({ segments, radius: 0.3, rotationRadians: -0.41 });
  const reverse = curve({ segments: [...segments].reverse().map(({ points }) => ({ points: [...points].reverse() })),
    radius: input.radius, rotationRadians: input.rotationRadians });
  assertBoundsClose(measureBezierExtents(reverse).bounds, measureBezierExtents(input).bounds, 1e-12);
});

test('contains deterministic dense samples for a varied curve corpus', () => {
  for (let seed = 1; seed <= 48; seed++) {
    const values = Array.from({ length: 8 }, (_, i) => {
      const n = Math.sin(seed * 91 + i * 37) * 19;
      return Math.round(n * 1e6) / 1e6;
    });
    const points = Array.from({ length: 4 }, (_, i) => ({ x: values[i * 2], y: values[i * 2 + 1] }));
    const input = curve({ segments: [{ points: seed % 2 ? points.slice(0, 3) : points }],
      pivot: { x: values[6], y: values[7] }, translation: { x: seed / 5, y: -seed / 7 },
      rotationRadians: seed * 0.173, radius: (seed % 9) / 8 });
    const result = measureBezierExtents(input);
    const dense = denseBounds(input, 2048);
    assert.equal(result.supported, true, `seed ${seed}`);
    assert.ok(result.bounds.minX <= dense.minX, `seed ${seed} minX`);
    assert.ok(result.bounds.minY <= dense.minY, `seed ${seed} minY`);
    assert.ok(result.bounds.maxX >= dense.maxX, `seed ${seed} maxX`);
    assert.ok(result.bounds.maxY >= dense.maxY, `seed ${seed} maxY`);
  }
});

test('returns explicit unsupported results for malformed, nonfinite, and excessive input', () => {
  assert.deepEqual(measureBezierExtents(null), { supported: false, reason: 'invalid-path' });
  assert.deepEqual(measureBezierExtents(curve({ radius: -1 })), { supported: false, reason: 'invalid-radius' });
  assert.deepEqual(measureBezierExtents(curve({ segments: [{ points: [
    { x: 0, y: 0 }, { x: NaN, y: 1 }, { x: 2, y: 0 },
  ] }] })), { supported: false, reason: 'invalid-control-point' });
  assert.deepEqual(measureBezierExtents(curve({ rotationRadians: Infinity })),
    { supported: false, reason: 'nonfinite-transform' });
  assert.deepEqual(measureBezierExtents(curve({ segments: Array(10001).fill({ points: [
    { x: 0, y: 0 }, { x: 1, y: 1 },
  ] }) })), { supported: false, reason: 'too-many-segments' });
  assert.deepEqual(measureBezierExtents(curve({ segments: [{ points: [
    { x: Number.MAX_VALUE, y: 0 }, { x: -Number.MAX_VALUE, y: 1 },
  ] }] })), { supported: false, reason: 'nonfinite-calculation' });
});
