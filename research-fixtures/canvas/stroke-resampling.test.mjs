import assert from 'node:assert/strict';
import test from 'node:test';
import { resampleConfirmedStroke } from './stroke-resampling.mjs';

const close = (actual, expected, epsilon = 1e-10) => {
  assert.equal(actual.length, expected.length);
  for (let index = 0; index < actual.length; index += 1) {
    assert.ok(Math.abs(actual[index].x - expected[index].x) <= epsilon, `x at ${index}`);
    assert.ok(Math.abs(actual[index].y - expected[index].y) <= epsilon, `y at ${index}`);
  }
};

test('carries spacing across a right angle and preserves the actual endpoint', () => {
  const points = [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 4 }];
  close(resampleConfirmedStroke(points, 2), [
    { x: 0, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 1 }, { x: 3, y: 3 }, { x: 3, y: 4 },
  ]);
});

test('skips zero-length runs without losing endpoints or phase', () => {
  const points = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 0 }, { x: 6, y: 0 }];
  close(resampleConfirmedStroke(points, 2), [
    { x: 0, y: 0 }, { x: 2, y: 0 }, { x: 4, y: 0 }, { x: 6, y: 0 },
  ]);
});

test('keeps exact multiples once and preserves both endpoints on a short stroke', () => {
  close(resampleConfirmedStroke([{ x: 1, y: 1 }, { x: 5, y: 1 }], 2), [
    { x: 1, y: 1 }, { x: 3, y: 1 }, { x: 5, y: 1 },
  ]);
  close(resampleConfirmedStroke([{ x: 2, y: -1 }, { x: 2.25, y: -1 }], 1), [
    { x: 2, y: -1 }, { x: 2.25, y: -1 },
  ]);
});

test('returns one point for an entirely stationary pen', () => {
  close(resampleConfirmedStroke([{ x: 4, y: -2 }, { x: 4, y: -2 }, { x: 4, y: -2 }], 0.5), [
    { x: 4, y: -2 },
  ]);
});

test('uses tiny steps and produces equivalent output when a straight segment is subdivided', () => {
  close(resampleConfirmedStroke([{ x: 0, y: 0 }, { x: 0.0003, y: 0 }], 0.0001), [
    { x: 0, y: 0 }, { x: 0.0001, y: 0 }, { x: 0.0002, y: 0 }, { x: 0.0003, y: 0 },
  ], 1e-12);
  close(
    resampleConfirmedStroke([{ x: -2, y: 3 }, { x: 10, y: 3 }], 2.5),
    resampleConfirmedStroke([{ x: -2, y: 3 }, { x: 1, y: 3 }, { x: 4, y: 3 }, { x: 10, y: 3 }], 2.5),
  );
});

test('matches an independent arc-distance reference on a bent polyline', () => {
  const points = [{ x: -1, y: 2 }, { x: 2, y: 6 }, { x: 8, y: 6 }, { x: 8, y: 1 }];
  const spacing = 2.25;
  const segments = [];
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length === 0) continue;
    segments.push({ a, b, start: total, length });
    total += length;
  }
  const reference = [points[0]];
  for (let distance = spacing; distance < total; distance += spacing) {
    const segment = segments.find((candidate) => distance <= candidate.start + candidate.length);
    const fraction = (distance - segment.start) / segment.length;
    reference.push({
      x: segment.a.x + (segment.b.x - segment.a.x) * fraction,
      y: segment.a.y + (segment.b.y - segment.a.y) * fraction,
    });
  }
  reference.push(points.at(-1));
  close(resampleConfirmedStroke(points, spacing), reference, 1e-9);
});

test('bounds input and generated sample counts before expanding long segments', () => {
  assert.throws(
    () => resampleConfirmedStroke([{ x: 0, y: 0 }, { x: 1, y: 0 }], 0.01, { maxSamples: 20 }),
    /sample limit/,
  );
  assert.throws(
    () => resampleConfirmedStroke([{ x: 0, y: 0 }, { x: 1, y: 0 }], 0.5, { maxInputPoints: 1 }),
    /input point limit/,
  );
});

test('rejects malformed coordinates, spacing, and limits', () => {
  assert.throws(() => resampleConfirmedStroke([{ x: 0, y: 0 }, { x: Infinity, y: 0 }], 1), /point/);
  assert.throws(() => resampleConfirmedStroke([{ x: 0, y: 0 }], 0), /spacing/);
  assert.throws(() => resampleConfirmedStroke([{ x: 0, y: 0 }], 1, { maxSamples: 0 }), /limit/);
});
