import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compareViewportRoundTrip} from './viewport-roundtrip.mjs';
import {
  beginRectangleZoomGesture,
  completeRectangleZoomGesture,
  StaleRectangleZoomGestureError,
} from './viewport-rectangle-zoom.mjs';

const editorOffset = {x: 40, y: 20};
const sourceViewport = {scrollX: -30, scrollY: 12, zoom: 0.75};
const unobscuredViewport = {x: 100, y: 50, width: 400, height: 300};
const zoomBounds = {min: 0.25, max: 4};

function zoomSelection(startClient, endClient, overrides = {}) {
  const offset = overrides.editorOffset ?? editorOffset;
  const viewport = overrides.viewport ?? sourceViewport;
  const gesture = beginRectangleZoomGesture({
    clientAnchor: startClient,
    editorOffset: offset,
    viewport,
  });
  return completeRectangleZoomGesture(gesture, {
    clientAnchor: endClient,
    editorOffset: overrides.finishEditorOffset ?? offset,
    viewport: overrides.finishViewport ?? viewport,
    unobscuredViewport: overrides.unobscuredViewport ?? unobscuredViewport,
    zoomBounds: overrides.zoomBounds ?? zoomBounds,
  });
}

test('fits a reverse drag through fractional zoom and nonzero editor offset', () => {
  const result = zoomSelection({x: 220, y: 140}, {x: 100, y: 80});

  assert.deepEqual(result.selection, {left: 110, top: 68, right: 270, bottom: 148});
  assert.equal(result.zoom, 2.5);
  assert.equal(result.viewport.scrollX, -86);
  assert.equal(result.viewport.scrollY, -36);
  assert.equal(result.clipped, false);
  assert.deepEqual(result.clipping, {left: 0, top: 0, right: 0, bottom: 0});

  const roundTrip = compareViewportRoundTrip({
    before: {
      clientAnchor: {x: 160, y: 110},
      editorOffset,
      viewport: sourceViewport,
    },
    after: {
      clientAnchor: {x: 300, y: 200},
      editorOffset,
      viewport: result.viewport,
    },
    tolerance: 1e-10,
  });
  assert.deepEqual(roundTrip.beforeScenePoint, {x: 190, y: 108});
  assert.deepEqual(roundTrip.afterScenePoint, {x: 190, y: 108});
  assert.equal(roundTrip.withinTolerance, true);
});

test('reports which selection edges are clipped by a restrictive minimum zoom', () => {
  const result = zoomSelection({x: 100, y: 80}, {x: 220, y: 140}, {
    zoomBounds: {min: 3, max: 4},
  });

  assert.equal(result.zoom, 3);
  assert.equal(result.clipped, true);
  assert.ok(Math.abs(result.clipping.left - 40 / 3) < 1e-12);
  assert.equal(result.clipping.top, 0);
  assert.ok(Math.abs(result.clipping.right - 40 / 3) < 1e-12);
  assert.equal(result.clipping.bottom, 0);
});

test('reports no clipping when a restrictive maximum zoom leaves extra space', () => {
  const result = zoomSelection({x: 100, y: 80}, {x: 220, y: 140}, {
    zoomBounds: {min: 0.25, max: 0.5},
  });

  assert.equal(result.zoom, 0.5);
  assert.equal(result.clipped, false);
  assert.deepEqual(result.clipping, {left: 0, top: 0, right: 0, bottom: 0});
});

test('rejects a collapsed rectangle', () => {
  assert.throws(
    () => zoomSelection({x: 100, y: 80}, {x: 100, y: 140}),
    /rectangle must have positive width and height/,
  );
});

test('rejects a gesture when the editor offset changes before completion', () => {
  assert.throws(
    () => zoomSelection({x: 100, y: 80}, {x: 220, y: 140}, {
      finishEditorOffset: {x: 41, y: 20},
    }),
    StaleRectangleZoomGestureError,
  );
});

test('rejects a gesture when its source viewport changes before completion', () => {
  assert.throws(
    () => zoomSelection({x: 100, y: 80}, {x: 220, y: 140}, {
      finishViewport: {...sourceViewport, zoom: 0.8},
    }),
    StaleRectangleZoomGestureError,
  );
});

test('validates destination geometry and zoom bounds', () => {
  assert.throws(() => zoomSelection({x: 100, y: 80}, {x: 220, y: 140}, {
    unobscuredViewport: {x: 0, y: 0, width: 0, height: 300},
  }), RangeError);
  assert.throws(() => zoomSelection({x: 100, y: 80}, {x: 220, y: 140}, {
    zoomBounds: {min: 2, max: 1},
  }), RangeError);
});
