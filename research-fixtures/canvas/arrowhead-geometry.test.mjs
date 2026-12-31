import assert from 'node:assert/strict';
import test from 'node:test';
import { measureCanvasArrowheadExtents } from './arrowhead-geometry.mjs';

function arrow(fields = {}) {
  return {
    points: [
      { x: 0, y: 0, radius: 0.5 },
      { x: 20, y: 0, radius: 0.5 },
    ],
    pivot: { x: 0, y: 0 },
    translation: { x: 0, y: 0 },
    rotationRadians: 0,
    headLength: 6,
    headWidth: 8,
    startBinding: null,
    endBinding: null,
    ...fields,
  };
}

test('combines shaft and start/end triangle bounds in scene coordinates', () => {
  const result = measureCanvasArrowheadExtents(arrow());
  assert.equal(result.supported, true);
  assert.deepEqual(result.bounds, { minX: -0.5, minY: -4, maxX: 20.5, maxY: 4 });
  assert.deepEqual(result.startTip, { x: 0, y: 0 });
  assert.deepEqual(result.endTip, { x: 20, y: 0 });
});

test('reversing a path swaps tip roles and preserves the combined bounds', () => {
  const input = arrow();
  const forward = measureCanvasArrowheadExtents(input);
  const reverse = measureCanvasArrowheadExtents({ ...input, points: [...input.points].reverse() });
  assert.deepEqual(reverse.bounds, forward.bounds);
  assert.deepEqual(reverse.startTip, forward.endTip);
  assert.deepEqual(reverse.endTip, forward.startTip);
});

test('skips repeated endpoint samples to find the first distinct neighbour', () => {
  const result = measureCanvasArrowheadExtents(arrow({ points: [
    { x: 0, y: 0, radius: 0.25 },
    { x: 0, y: 0, radius: 0.25 },
    { x: 20, y: 0, radius: 0.25 },
    { x: 20, y: 0, radius: 0.25 },
  ] }));
  assert.equal(result.supported, true);
  assert.deepEqual(result.bounds, { minX: -0.25, minY: -4, maxX: 20.25, maxY: 4 });
});

test('keeps both triangle tips for short segments', () => {
  const result = measureCanvasArrowheadExtents(arrow({ points: [
    { x: 0, y: 0, radius: 0.25 },
    { x: 3, y: 0, radius: 0.25 },
  ] }));
  assert.equal(result.supported, true);
  assert.deepEqual(result.bounds, { minX: -3, minY: -4, maxX: 6, maxY: 4 });
});

test('transforms head triangles through a quarter turn around the pivot', () => {
  const result = measureCanvasArrowheadExtents(arrow({
    points: [{ x: 0, y: 0, radius: 0.5 }, { x: 20, y: 0, radius: 0.5 }],
    pivot: { x: 0, y: 0 },
    translation: { x: 10, y: -3 },
    rotationRadians: Math.PI / 2,
  }));
  assert.equal(result.supported, true);
  assert.deepEqual(result.bounds, { minX: 6, minY: -3.5, maxX: 14, maxY: 17.5 });
});

test('includes a viewport that intersects only the painted end tip', () => {
  const result = measureCanvasArrowheadExtents(arrow());
  const viewport = { minX: 2.5, minY: 1, maxX: 3.5, maxY: 1.5 };
  const shaft = { minX: 0, minY: -0.5, maxX: 20, maxY: 0.5 };
  const intersects = (a, b) => a.minX <= b.maxX && a.maxX >= b.minX &&
    a.minY <= b.maxY && a.maxY >= b.minY;
  assert.equal(intersects(shaft, viewport), false);
  assert.equal(intersects(result.bounds, viewport), true);

});

test('reports collapsed paths and bound arrows as unsupported', () => {
  assert.deepEqual(measureCanvasArrowheadExtents(arrow({ points: [
    { x: 2, y: 3, radius: 1 }, { x: 2, y: 3, radius: 1 },
  ] })), { supported: false, reason: 'collapsed-path' });
  assert.deepEqual(measureCanvasArrowheadExtents(arrow({ startBinding: { elementId: 'x' } })), {
    supported: false, reason: 'bound-arrow-unsupported',
  });
  assert.deepEqual(measureCanvasArrowheadExtents(arrow({ endBinding: { elementId: 'x' } })), {
    supported: false, reason: 'bound-arrow-unsupported',
  });
});

test('rejects invalid head dimensions and coordinate arithmetic overflow', () => {
  assert.equal(measureCanvasArrowheadExtents(arrow({ headLength: 0 })).reason,
    'invalid-head-dimensions');
  assert.equal(measureCanvasArrowheadExtents(arrow({ headWidth: Infinity })).reason,
    'invalid-head-dimensions');
  assert.equal(measureCanvasArrowheadExtents(arrow({
    points: [
      { x: -Number.MAX_VALUE, y: 0, radius: 0 },
      { x: Number.MAX_VALUE, y: 0, radius: 0 },
    ],
  })).reason, 'nonfinite-bounds');
});
