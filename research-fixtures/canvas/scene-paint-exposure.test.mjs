import assert from 'node:assert/strict';
import test from 'node:test';
import { measureScenePaintExposure } from './scene-paint-exposure.mjs';

const view = (generation, startTime, viewport = rect(0, 0, 4, 3)) => ({ generation, startTime, viewport });
const tile = (generation, time, x, y, width, height) => ({ generation, time, rect: rect(x, y, width, height) });
const rect = (x, y, width, height) => ({ x, y, width, height });
const measure = (views, completions, observedUntil, limits = {}) =>
  measureScenePaintExposure({ views, completions, observedUntil, ...limits });

test('sorts out-of-order completions and batches duplicate overlapping arrivals at one instant', () => {
  const [result] = measure([view('a', 0)], [
    tile('a', 5, 2, 0, 2, 3),
    tile('a', 2, 0, 0, 2, 3),
    tile('a', 2, 0, 0, 3, 3),
  ], 8);
  assert.deepEqual(result.timeline, [
    { time: 2, coveredArea: 9, uncoveredArea: 3 },
    { time: 5, coveredArea: 12, uncoveredArea: 0 },
  ]);
  assert.equal(result.firstCoverageAt, 2);
  assert.equal(result.completeCoverageAt, 5);
  assert.equal(result.timeToFirstCoverage, 2);
  assert.equal(result.timeToCompleteCoverage, 5);
  assert.equal(result.exposureAreaTime, 33);
});

test('clips coverage to viewport margins and counts overlaps only once', () => {
  const [result] = measure([view(1, 4)], [
    tile(1, 5, -2, -1, 4, 3),
    tile(1, 7, 0, 0, 8, 3),
  ], 9);
  assert.deepEqual(result.timeline, [
    { time: 5, coveredArea: 4, uncoveredArea: 8 },
    { time: 7, coveredArea: 12, uncoveredArea: 0 },
  ]);
  assert.equal(result.exposureAreaTime, 28);
});

test('retains a one-pixel gap as incomplete coverage', () => {
  const [result] = measure([view('gap', 0)], [
    tile('gap', 1, 0, 0, 1, 3),
    tile('gap', 2, 2, 0, 2, 3),
  ], 4);
  assert.equal(result.uncoveredAreaAtEnd, 3);
  assert.equal(result.completeCoverageAt, null);
  assert.equal(result.complete, false);
  assert.equal(result.exposureAreaTime, 27);
});

test('viewport generations fence late completions from earlier views', () => {
  const results = measure([view('old', 0), view('new', 3, rect(10, 10, 2, 2))], [
    tile('old', 1, 0, 0, 2, 3),
    tile('old', 4, 2, 0, 2, 3),
    tile('new', 4, 10, 10, 2, 2),
  ], 8);
  assert.equal(results[0].endTime, 3);
  assert.equal(results[0].completeCoverageAt, null);
  assert.equal(results[0].uncoveredAreaAtEnd, 6);
  assert.equal(results[1].completeCoverageAt, 4);
  assert.equal(results[1].timeToCompleteCoverage, 1);
});

test('a trace with no completions remains incomplete through observation end', () => {
  const [result] = measure([view('empty', 2)], [], 7);
  assert.deepEqual(result, {
    generation: 'empty', startTime: 2, endTime: 7, viewportArea: 12,
    firstCoverageAt: null, completeCoverageAt: null,
    timeToFirstCoverage: null, timeToCompleteCoverage: null,
    uncoveredAreaAtEnd: 12, exposureAreaTime: 60, complete: false, timeline: [],
  });
});

test('tiny integer traces agree with an independent cell-count oracle', () => {
  const cases = [
    [tile(1, 1, 0, 0, 2, 2), tile(1, 3, 1, 1, 2, 2)],
    [tile(1, 2, -1, 1, 3, 2), tile(1, 4, 2, 0, 2, 3)],
    [tile(1, 3, 0, 0, 1, 3), tile(1, 3, 1, 0, 3, 3)],
    [tile(1, 2, 0, 0, 1, 1), tile(1, 5, 3, 2, 1, 1)],
  ];
  for (const completions of cases) {
    const expected = [];
    let covered = new Set();
    for (const time of [...new Set(completions.map((item) => item.time))].sort((a, b) => a - b)) {
      for (const item of completions.filter((candidate) => candidate.time === time)) {
        for (let y = Math.max(0, item.rect.y); y < Math.min(3, item.rect.y + item.rect.height); y += 1) {
          for (let x = Math.max(0, item.rect.x); x < Math.min(4, item.rect.x + item.rect.width); x += 1) {
            covered.add(`${x},${y}`);
          }
        }
      }
      expected.push({ time, coveredArea: covered.size, uncoveredArea: 12 - covered.size });
    }
    assert.deepEqual(measure([view(1, 0)], completions, 6)[0].timeline, expected);
  }
});

test('rejects malformed geometry, duplicate generations, and work beyond limits', () => {
  assert.throws(() => measure([view('x', 0)], [tile('x', 1, 0, 0, -1, 2)], 2), /completion 0/);
  assert.throws(() => measure([view('x', 0), view('x', 1)], [], 2), /unique/);
  assert.throws(() => measure([view('x', 0, rect(0, 0, 0, 2))], [], 2), /view 0/);
  assert.throws(() => measure([view('x', 0)], [
    tile('x', 1, 0, 0, 1, 1), tile('x', 2, 1, 0, 1, 1),
  ], 3, { maxCompletions: 1 }), /completion limit/);
  assert.throws(() => measure([view('x', 0)], [
    tile('x', 1, 0, 0, 1, 1), tile('x', 2, 1, 0, 1, 1),
  ], 3, { maxRectanglesPerView: 1 }), /rectangle limit/);
  assert.throws(() => measure([view('x', -Number.MAX_VALUE)], [], Number.MAX_VALUE), /exposure area-time/);
});
