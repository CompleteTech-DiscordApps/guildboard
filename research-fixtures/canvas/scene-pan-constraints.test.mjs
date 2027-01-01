import assert from 'node:assert/strict';
import {test} from 'node:test';
import {proposeScenePan} from './scene-pan-constraints.mjs';
import {compareViewportRoundTrip} from './viewport-roundtrip.mjs';

const viewport = {x: 0, y: 0, width: 100, height: 80};

test('leaves a visible target alone and reports no zoom change', () => {
  assert.deepEqual(proposeScenePan({
    targetBounds: {x: 20, y: 20, width: 10, height: 10},
    usableViewport: viewport,
    obstructions: [],
    zoom: 2,
  }), {
    status: 'placed',
    reason: null,
    scrollDelta: {x: 0, y: 0},
    clientTranslation: {x: 0, y: 0},
    zoom: 2,
  });
});

test('moves the smallest distance to avoid overlapping controls', () => {
  const result = proposeScenePan({
    targetBounds: {x: 40, y: 30, width: 20, height: 20},
    usableViewport: viewport,
    obstructions: [
      {x: 45, y: 25, width: 20, height: 30},
      {x: 45, y: 25, width: 20, height: 30},
    ],
    zoom: 2,
  });
  assert.deepEqual(result, {
    status: 'placed', reason: null,
    scrollDelta: {x: -7.5, y: 0},
    clientTranslation: {x: -15, y: 0},
    zoom: 2,
  });
});

test('finds a narrow open gap between controls', () => {
  const result = proposeScenePan({
    targetBounds: {x: 40, y: 25, width: 10, height: 10},
    usableViewport: {x: 0, y: 0, width: 80, height: 60},
    obstructions: [
      {x: 0, y: 0, width: 80, height: 20},
      {x: 0, y: 32, width: 80, height: 20},
    ],
    zoom: 1,
  });
  assert.deepEqual(result.clientTranslation, {x: 0, y: -3});
});

test('breaks equal-distance placement ties by x, then y', () => {
  const result = proposeScenePan({
    targetBounds: {x: 40, y: 30, width: 10, height: 10},
    usableViewport: {x: 0, y: 0, width: 100, height: 80},
    obstructions: [{x: 35, y: 25, width: 20, height: 20}],
    zoom: 1,
  });
  assert.deepEqual(result.clientTranslation, {x: -15, y: 0});
});

test('brings an offscreen target into the usable viewport', () => {
  const result = proposeScenePan({
    targetBounds: {x: 120, y: -15, width: 20, height: 10},
    usableViewport: viewport,
    obstructions: [],
    zoom: 0.5,
  });
  assert.deepEqual(result.clientTranslation, {x: -40, y: 15});
  assert.deepEqual(result.scrollDelta, {x: -80, y: 30});
});

test('reports an explicit fallback when no unobstructed placement can fit', () => {
  const result = proposeScenePan({
    targetBounds: {x: -20, y: 0, width: 120, height: 10},
    usableViewport: viewport,
    obstructions: [],
    zoom: 1.5,
  });
  assert.deepEqual(result, {
    status: 'fallback', reason: 'target-does-not-fit',
    scrollDelta: {x: 0, y: 0}, clientTranslation: {x: 0, y: 0}, zoom: 1.5,
  });
});

test('keeps zoom and target geometry unchanged on an obstruction fallback', () => {
  const result = proposeScenePan({
    targetBounds: {x: 30, y: 25, width: 20, height: 20},
    usableViewport: {x: 0, y: 0, width: 20, height: 20},
    obstructions: [{x: 0, y: 0, width: 20, height: 20}],
    zoom: 3,
  });
  assert.equal(result.status, 'fallback');
  assert.equal(result.reason, 'no-unobstructed-placement');
  assert.deepEqual(result.scrollDelta, {x: 0, y: 0});
  assert.equal(result.zoom, 3);
});

test('a second application makes no further movement', () => {
  const input = {
    targetBounds: {x: 90, y: 35, width: 12, height: 12},
    usableViewport: viewport,
    obstructions: [{x: 70, y: 30, width: 20, height: 22}],
    zoom: 2,
  };
  const first = proposeScenePan(input);
  const second = proposeScenePan({
    ...input,
    targetBounds: {
      ...input.targetBounds,
      x: input.targetBounds.x + first.clientTranslation.x,
      y: input.targetBounds.y + first.clientTranslation.y,
    },
  });
  assert.notDeepEqual(first.clientTranslation, {x: 0, y: 0});
  assert.deepEqual(second.clientTranslation, {x: 0, y: 0});
});

test('round trips the reported scene displacement through viewport math', () => {
  const result = proposeScenePan({
    targetBounds: {x: 110, y: 20, width: 20, height: 20},
    usableViewport: viewport,
    obstructions: [],
    zoom: 0.5,
  });
  const before = {
    clientAnchor: {x: 115, y: 25}, editorOffset: {x: 10, y: 5},
    viewport: {scrollX: 4, scrollY: -2, zoom: result.zoom},
  };
  const after = {
    ...before,
    clientAnchor: {
      x: before.clientAnchor.x + result.clientTranslation.x,
      y: before.clientAnchor.y + result.clientTranslation.y,
    },
    viewport: {
      ...before.viewport,
      scrollX: before.viewport.scrollX + result.scrollDelta.x,
      scrollY: before.viewport.scrollY + result.scrollDelta.y,
    },
  };
  const roundTrip = compareViewportRoundTrip({before, after});
  assert.deepEqual(roundTrip.drift, {x: 0, y: 0});
  assert.deepEqual(result.clientTranslation, {x: -30, y: 0});
});

test('rejects malformed bounds, zoom and an unbounded obstruction list', () => {
  const base = {
    targetBounds: {x: 1, y: 2, width: 3, height: 4},
    usableViewport: viewport,
    obstructions: [],
    zoom: 1,
  };
  for (const input of [
    {...base, targetBounds: {...base.targetBounds, width: 0}},
    {...base, usableViewport: {...viewport, height: NaN}},
    {...base, zoom: 0},
    {...base, obstructions: Array(65).fill({x: 0, y: 0, width: 1, height: 1})},
    {...base, obstructions: [{x: 0, y: 0, width: -1, height: 1}]},
  ]) assert.throws(() => proposeScenePan(input), RangeError);
});
