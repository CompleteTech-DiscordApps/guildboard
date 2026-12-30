import assert from 'node:assert/strict';
import test from 'node:test';
import { clipPolylineToViewport } from './stroke-clipping.mjs';

const viewport = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
const clip = (segments, options = {}) => clipPolylineToViewport(
  segments, options.viewport ?? viewport, options.padding ?? 0, options.limit ?? 100,
);
const segment = (x1, y1, x2, y2) => ({ from: { x: x1, y: y1 }, to: { x: x2, y: y2 } });
const run = (...segments) => ({ segments });
const item = (sourceSegmentIndex, entryFraction, exitFraction) => ({
  sourceSegmentIndex, entryFraction, exitFraction,
});

test('clips a crossing whose two endpoints are outside using hand-calculated fractions', () => {
  assert.deepEqual(clip([segment(-2, 5, 12, 5)]), {
    supported: true,
    runs: [run(item(0, 1 / 7, 6 / 7))],
  });
});

test('retains a corner tangency as a zero-length visible interval', () => {
  assert.deepEqual(clip([segment(-1, 1, 1, -1)]), {
    supported: true,
    runs: [run(item(0, 0.5, 0.5))],
  });
});

test('keeps repeated points inside and excludes repeated points outside', () => {
  assert.deepEqual(clip([segment(4, 6, 4, 6), segment(12, 6, 12, 6)]), {
    supported: true,
    runs: [run(item(0, 0, 1))],
  });
});

test('retains a segment overlapping the viewport edge', () => {
  assert.deepEqual(clip([segment(-5, 0, 15, 0)]), {
    supported: true,
    runs: [run(item(0, 0.25, 0.75))],
  });
});

test('preserves traversal direction and source fractions when reversed', () => {
  assert.deepEqual(clip([segment(12, 5, -2, 5)]), {
    supported: true,
    runs: [run(item(0, 1 / 7, 6 / 7))],
  });
});

test('returns an empty result when nothing is visible', () => {
  assert.deepEqual(clip([segment(-4, -2, -1, -2)]), { supported: true, runs: [] });
  assert.deepEqual(clip([]), { supported: true, runs: [] });
});

test('joins only adjacent visible segments and never bridges a hidden excursion', () => {
  assert.deepEqual(clip([
    segment(2, 2, 5, 5),
    segment(5, 5, 8, 8),
    segment(8, 8, 14, 8),
    segment(14, 8, 16, 8),
    segment(16, 8, 7, 8),
  ]), {
    supported: true,
    runs: [
      run(item(0, 0, 1), item(1, 0, 1), item(2, 0, 1 / 3)),
      run(item(4, 2 / 3, 1)),
    ],
  });
});

test('applies caller paint padding before clipping', () => {
  assert.deepEqual(clip([segment(-2, 5, -1, 5)], { padding: 2 }), {
    supported: true,
    runs: [run(item(0, 0, 1))],
  });
});

test('returns a clear fallback without partial output when the output limit is reached', () => {
  assert.deepEqual(clip([segment(1, 1, 2, 2), segment(2, 2, 3, 3)], { limit: 1 }), {
    supported: false,
    reason: 'output-limit',
  });
});

test('rejects malformed bounds, padding, limits, segments, and arithmetic overflow', () => {
  assert.equal(clip([], { viewport: { ...viewport, maxX: -1 } }).reason, 'invalid-viewport');
  assert.equal(clip([], { padding: -1 }).reason, 'invalid-paint-padding');
  assert.equal(clip([], { limit: 1.5 }).reason, 'invalid-output-limit');
  assert.equal(clip([segment(0, 0, NaN, 1)]).reason, 'invalid-segment');
  assert.equal(clip([segment(-Number.MAX_VALUE, 0, Number.MAX_VALUE, 0)]).reason,
    'nonfinite-segment');
});
