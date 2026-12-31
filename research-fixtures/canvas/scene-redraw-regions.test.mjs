import assert from 'node:assert/strict';
import test from 'node:test';
import { measureSceneRedrawRegions } from './scene-redraw-regions.mjs';

const viewport = { x: 0, y: 0, width: 10, height: 10 };
const rect = (x, y, width, height) => ({ x, y, width, height });
const change = (before, after) => ({ before, after });

test('additions, removals, movement, and padding include both clipped footprints', () => {
  const result = measureSceneRedrawRegions({
    viewport,
    padding: 1,
    changes: [
      change(null, rect(-2, -2, 4, 4)),
      change(rect(8, 8, 4, 4), null),
      change(rect(1, 5, 2, 2), rect(5, 5, 2, 2)),
    ],
  });
  assert.deepEqual(result, {
    area: 49,
    complete: true,
    processedChanges: 3,
    invalidChanges: 0,
    limitReached: false,
  });
});

test('overlapping and nested rectangles count once; edge contacts add no overlap', () => {
  const result = measureSceneRedrawRegions({
    viewport,
    changes: [
      change(rect(1, 1, 5, 5), rect(3, 3, 2, 2)),
      change(rect(6, 1, 2, 2), rect(8, 1, 2, 2)),
    ],
  });
  assert.equal(result.area, 33);
  assert.equal(result.complete, true);
});

test('offscreen and zero-area footprints contribute no area', () => {
  const result = measureSceneRedrawRegions({
    viewport,
    changes: [
      change(rect(-5, 0, 2, 2), null),
      change(rect(4, 4, 0, 8), rect(2, 2, 0, 0)),
    ],
  });
  assert.equal(result.area, 0);
  assert.equal(result.complete, true);
});

test('fractional coordinates and fractional padding retain exact union area', () => {
  const result = measureSceneRedrawRegions({
    viewport: rect(0, 0, 4, 4),
    padding: 0.25,
    changes: [change(rect(0.5, 0.5, 1, 1), rect(1.25, 0.5, 1, 1))],
  });
  assert.equal(result.area, 3.375);
  assert.equal(result.complete, true);
});

test('invalid geometry reports incomplete coverage and keeps valid footprints', () => {
  const result = measureSceneRedrawRegions({
    viewport,
    changes: [
      change(rect(1, 1, 2, 2), rect(4, 4, NaN, 1)),
      change(null, null),
    ],
  });
  assert.deepEqual(result, {
    area: 4,
    complete: false,
    processedChanges: 2,
    invalidChanges: 2,
    limitReached: false,
  });
});

test('input limits bound processing and flag omitted changes', () => {
  const changes = [
    change(null, rect(0, 0, 1, 1)),
    change(null, rect(1, 0, 1, 1)),
    change(null, rect(2, 0, 1, 1)),
  ];
  const result = measureSceneRedrawRegions({ viewport, changes, maxChanges: 2 });
  assert.deepEqual(result, {
    area: 2,
    complete: false,
    processedChanges: 2,
    invalidChanges: 0,
    limitReached: true,
  });
  assert.equal(measureSceneRedrawRegions({
    viewport, changes: Array.from({ length: 257 }, () => change(null, rect(1, 1, 1, 1))),
  }).limitReached, true);
});

test('malformed top-level inputs are incomplete without processing changes', () => {
  assert.deepEqual(measureSceneRedrawRegions({ viewport, changes: {}, padding: -1 }), {
    area: 0, complete: false, processedChanges: 0, invalidChanges: 0, limitReached: false,
  });
  assert.deepEqual(measureSceneRedrawRegions({
    viewport: rect(0, 0, Infinity, 10), changes: [],
  }), {
    area: 0, complete: false, processedChanges: 0, invalidChanges: 0, limitReached: false,
  });
});

test('unrepresentable union area is incomplete instead of returning infinity', () => {
  const hugeViewport = rect(0, 0, 1e200, 1e200);
  const result = measureSceneRedrawRegions({
    viewport: hugeViewport,
    changes: [change(null, hugeViewport)],
  });
  assert.deepEqual(result, {
    area: null,
    complete: false,
    processedChanges: 1,
    invalidChanges: 0,
    limitReached: false,
  });
});

test('small integer cases match an independent occupied-pixel grid', () => {
  const cases = [
    [change(rect(-1, 0, 3, 2), rect(2, 1, 2, 3))],
    [change(null, rect(0, 0, 2, 2)), change(rect(1, 1, 3, 2), null)],
    [change(rect(0, 0, 4, 4), rect(1, 1, 2, 2)), change(rect(3, 0, 2, 4), null)],
    [change(rect(-4, -4, 2, 2), null), change(rect(8, 8, 4, 4), rect(9, 9, 1, 1))],
  ];

  for (const changes of cases) {
    const expectedPixels = new Set();
    for (const item of changes) {
      for (const footprint of [item.before, item.after]) {
        if (!footprint) continue;
        for (let y = Math.max(0, footprint.y); y < Math.min(10, footprint.y + footprint.height); y += 1) {
          for (let x = Math.max(0, footprint.x); x < Math.min(10, footprint.x + footprint.width); x += 1) {
            expectedPixels.add(`${x},${y}`);
          }
        }
      }
    }
    assert.equal(measureSceneRedrawRegions({ viewport, changes }).area, expectedPixels.size);
  }
});
