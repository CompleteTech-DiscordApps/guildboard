import assert from 'node:assert/strict';
import test from 'node:test';
import { measureCanvasPathExtents } from './canvas-path-extents.mjs';

function path(fields = {}) {
  return {
    type: 'freehand',
    points: [{ x: 0, y: 0, radius: 1 }],
    pivot: { x: 0, y: 0 },
    translation: { x: 0, y: 0 },
    rotationRadians: 0,
    ...fields,
  };
}

function independentDiscBounds(input) {
  const centers = input.points.map(({ x, y }) => {
    const dx = x - input.pivot.x;
    const dy = y - input.pivot.y;
    const c = Math.cos(input.rotationRadians);
    const s = Math.sin(input.rotationRadians);
    return {
      x: input.pivot.x + input.translation.x + c * dx - s * dy,
      y: input.pivot.y + input.translation.y + s * dx + c * dy,
    };
  });
  return {
    minX: Math.min(...centers.map((center, i) => center.x - input.points[i].radius)),
    minY: Math.min(...centers.map((center, i) => center.y - input.points[i].radius)),
    maxX: Math.max(...centers.map((center, i) => center.x + input.points[i].radius)),
    maxY: Math.max(...centers.map((center, i) => center.y + input.points[i].radius)),
  };
}

test('measures transformed round sample discs with variable caller-resolved radii', () => {
  const input = path({
    points: [
      { x: -8, y: -3, radius: 0.5 },
      { x: 4, y: 7, radius: 3.25 },
      { x: 11, y: -2, radius: 1.75 },
    ],
    pivot: { x: -2, y: 5 },
    translation: { x: -13, y: 6 },
    rotationRadians: Math.PI / 2,
  });
  const result = measureCanvasPathExtents(input);
  assert.equal(result.supported, true);
  assert.deepEqual(result.bounds, independentDiscBounds(input));
  assert.deepEqual(result.assumptions, {
    cap: 'round',
    join: 'round',
    segmentRadius: 'linear between adjacent samples',
    transformOrder: 'rotate around pivot, then translate',
    radii: 'caller-resolved board-space stroke radii',
  });
});

test('a straight segment has the same bounds when its endpoints are reversed', () => {
  const points = [
    { x: -10, y: -4, radius: 2 },
    { x: 5, y: 9, radius: 0.75 },
  ];
  const forward = path({ type: 'segment', points, pivot: { x: 1, y: -2 },
    translation: { x: -3, y: -6 }, rotationRadians: -Math.PI / 2 });
  const reverse = { ...forward, points: [...points].reverse() };
  assert.deepEqual(measureCanvasPathExtents(forward).bounds, independentDiscBounds(forward));
  assert.deepEqual(measureCanvasPathExtents(reverse).bounds, measureCanvasPathExtents(forward).bounds);
});

test('repeated samples and one-point freehand strokes retain disc bounds', () => {
  const repeated = path({ points: [
    { x: -2, y: 3, radius: 1 },
    { x: -2, y: 3, radius: 4 },
    { x: 6, y: -5, radius: 2 },
  ] });
  assert.deepEqual(measureCanvasPathExtents(repeated).bounds, independentDiscBounds(repeated));

  const dot = path({ points: [{ x: -7, y: -11, radius: 2.5 }] });
  assert.deepEqual(measureCanvasPathExtents(dot).bounds, {
    minX: -9.5, minY: -13.5, maxX: -4.5, maxY: -8.5,
  });
});

test('zero-radius samples are supported and unsupported caps or joins are explicit', () => {
  const hairline = path({ points: [{ x: -1, y: 2, radius: 0 }] });
  assert.deepEqual(measureCanvasPathExtents(hairline).bounds, {
    minX: -1, minY: 2, maxX: -1, maxY: 2,
  });
  assert.deepEqual(measureCanvasPathExtents(path({ cap: 'square' })), {
    supported: false, reason: 'cap-unsupported',
  });
  assert.deepEqual(measureCanvasPathExtents(path({ join: 'bevel' })), {
    supported: false, reason: 'join-unsupported',
  });
});

test('curves, nonempty effects, and malformed path kinds return unsupported results', () => {
  assert.deepEqual(measureCanvasPathExtents(path({ type: 'curve' })), {
    supported: false, reason: 'curves-unsupported',
  });
  assert.deepEqual(measureCanvasPathExtents(path({ effects: ['shadow'] })), {
    supported: false, reason: 'effects-unsupported',
  });
  assert.deepEqual(measureCanvasPathExtents(path({ type: 'ellipse' })), {
    supported: false, reason: 'path-type-unsupported',
  });
});

test('nonfinite samples, transforms, and arithmetic overflow are unsupported', () => {
  assert.equal(measureCanvasPathExtents(path({ points: [{ x: Infinity, y: 0, radius: 1 }] })).reason,
    'invalid-sample');
  assert.equal(measureCanvasPathExtents(path({ rotationRadians: NaN })).reason, 'nonfinite-transform');
  assert.equal(measureCanvasPathExtents(path({
    points: [{ x: Number.MAX_VALUE, y: 0, radius: 1 }],
    pivot: { x: -Number.MAX_VALUE, y: 0 },
  })).reason, 'nonfinite-bounds');
});

test('invalid radii and segment arity do not produce partial bounds', () => {
  assert.deepEqual(measureCanvasPathExtents(path({ points: [{ x: 0, y: 0, radius: -1 }] })), {
    supported: false, reason: 'invalid-sample',
  });
  assert.deepEqual(measureCanvasPathExtents(path({ type: 'segment' })), {
    supported: false, reason: 'segment-needs-two-points',
  });
});
