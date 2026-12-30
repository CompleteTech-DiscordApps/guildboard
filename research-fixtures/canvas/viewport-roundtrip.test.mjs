import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compareViewportRoundTrip, scenePointAtClientAnchor} from './viewport-roundtrip.mjs';

test('maps a client anchor through nonzero embedded offsets and fractional zoom', () => {
  assert.deepEqual(scenePointAtClientAnchor({
    clientAnchor: {x: 150, y: 90},
    editorOffset: {x: 50, y: 30},
    viewport: {scrollX: -20, scrollY: 10, zoom: 0.5},
  }), {x: 220, y: 110});
  assert.deepEqual(scenePointAtClientAnchor({
    clientAnchor: {x: 15, y: -5},
    editorOffset: {x: 20, y: 5},
    viewport: {scrollX: 5, scrollY: -5, zoom: 0.5},
  }), {x: -15, y: -15});
});

test('reports zero scene drift when a stationary client anchor is preserved through zoom', () => {
  const result = compareViewportRoundTrip({
    before: {clientAnchor: {x: 170, y: 100}, editorOffset: {x: 50, y: 30},
      viewport: {scrollX: -20, scrollY: 10, zoom: 0.5}},
    after: {clientAnchor: {x: 170, y: 100}, editorOffset: {x: 50, y: 30},
      viewport: {scrollX: -110, scrollY: -42.5, zoom: 0.8}},
    tolerance: 1e-10,
  });
  assert.deepEqual(result.beforeScenePoint, {x: 260, y: 130});
  assert.deepEqual(result.afterScenePoint, {x: 260, y: 130});
  assert.deepEqual(result.translation, {x: 0, y: 0});
  assert.deepEqual(result.drift, {x: 0, y: 0});
  assert.equal(result.driftDistance, 0);
  assert.equal(result.withinTolerance, true);
});

test('reports moving pinch midpoint translation separately from scene drift', () => {
  const result = compareViewportRoundTrip({
    before: {clientAnchor: {x: 200, y: 120}, editorOffset: {x: 40, y: 20},
      viewport: {scrollX: -50, scrollY: 30, zoom: 0.5}},
    after: {clientAnchor: {x: 220, y: 110}, editorOffset: {x: 40, y: 20},
      viewport: {scrollX: -38, scrollY: 24, zoom: 0.8}},
    tolerance: 5,
  });
  assert.deepEqual(result.beforeScenePoint, {x: 370, y: 170});
  assert.deepEqual(result.afterScenePoint, {x: 263, y: 88.5});
  assert.deepEqual(result.translation, {x: 20, y: -10});
  assert.deepEqual(result.drift, {x: -107, y: -81.5});
  assert.equal(result.driftDistance, Math.hypot(107, 81.5));
  assert.equal(result.withinTolerance, false);
});

test('includes embedded editor movement in client translation and scene drift', () => {
  const result = compareViewportRoundTrip({
    before: {clientAnchor: {x: 100, y: 70}, editorOffset: {x: 20, y: 10},
      viewport: {scrollX: 0, scrollY: 0, zoom: 1}},
    after: {clientAnchor: {x: 100, y: 70}, editorOffset: {x: 25, y: 5},
      viewport: {scrollX: 5, scrollY: 5, zoom: 1}},
  });
  assert.deepEqual(result.translation, {x: 0, y: 0});
  assert.deepEqual(result.editorTranslation, {x: 5, y: -5});
  assert.deepEqual(result.drift, {x: -10, y: 0});
  assert.equal(result.withinTolerance, false);
});

test('uses a caller tolerance and defaults to exact zero drift', () => {
  const input = {
    before: {clientAnchor: {x: 10, y: 10}, editorOffset: {x: 0, y: 0},
      viewport: {scrollX: 0, scrollY: 0, zoom: 1}},
    after: {clientAnchor: {x: 10.25, y: 10}, editorOffset: {x: 0, y: 0},
      viewport: {scrollX: 0, scrollY: 0, zoom: 1}},
  };
  assert.equal(compareViewportRoundTrip({...input, tolerance: 0.25}).withinTolerance, true);
  assert.equal(compareViewportRoundTrip(input).withinTolerance, false);
});

test('rejects invalid zoom scales, tolerance, and nonfinite coordinates', () => {
  const observation = {clientAnchor: {x: 1, y: 2}, editorOffset: {x: 0, y: 0},
    viewport: {scrollX: 0, scrollY: 0, zoom: 1}};
  for (const zoom of [0, -1, NaN, Infinity, '1']) {
    assert.throws(() => scenePointAtClientAnchor({...observation,
      viewport: {...observation.viewport, zoom}}), RangeError);
  }
  for (const value of [NaN, Infinity, -Infinity]) {
    for (const input of [
      {...observation, clientAnchor: {x: value, y: 2}},
      {...observation, clientAnchor: {x: 1, y: value}},
      {...observation, editorOffset: {x: value, y: 0}},
      {...observation, editorOffset: {x: 0, y: value}},
      {...observation, viewport: {...observation.viewport, scrollX: value}},
      {...observation, viewport: {...observation.viewport, scrollY: value}},
    ]) assert.throws(() => scenePointAtClientAnchor(input), RangeError);
  }
  for (const tolerance of [-1, NaN, Infinity]) {
    assert.throws(() => compareViewportRoundTrip({before: observation, after: observation, tolerance}), RangeError);
  }
});

