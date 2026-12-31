import assert from 'node:assert/strict';
import {test} from 'node:test';
import {scenePointAtClientAnchor} from './viewport-roundtrip.mjs';
import {fitSceneViewport} from './scene-viewport-fit.mjs';

const limits = {min: 0.05, max: 8};

function clientForScene(scene, viewport, camera) {
  return {
    x: (viewport.x ?? 0) + (scene.x + camera.scrollX) * camera.zoom,
    y: (viewport.y ?? 0) + (scene.y + camera.scrollY) * camera.zoom,
  };
}

function assertBoundsMapInside(result, bounds, viewport, insets = {}) {
  const left = (viewport.x ?? 0) + (insets.left ?? 0);
  const top = (viewport.y ?? 0) + (insets.top ?? 0);
  const right = (viewport.x ?? 0) + viewport.width - (insets.right ?? 0);
  const bottom = (viewport.y ?? 0) + viewport.height - (insets.bottom ?? 0);
  for (const point of [
    {x: bounds.minX, y: bounds.minY}, {x: bounds.maxX, y: bounds.minY},
    {x: bounds.minX, y: bounds.maxY}, {x: bounds.maxX, y: bounds.maxY},
  ]) {
    const client = clientForScene(point, viewport, result.camera);
    assert.ok(client.x >= left - 1e-8 && client.x <= right + 1e-8, `${client.x} outside [${left}, ${right}]`);
    assert.ok(client.y >= top - 1e-8 && client.y <= bottom + 1e-8, `${client.y} outside [${top}, ${bottom}]`);
    const mappedBack = scenePointAtClientAnchor({clientAnchor: client,
      editorOffset: {x: viewport.x ?? 0, y: viewport.y ?? 0},
      viewport: {scrollX: result.camera.scrollX, scrollY: result.camera.scrollY, zoom: result.camera.zoom}});
    assert.ok(Math.abs(mappedBack.x - point.x) < 1e-8);
    assert.ok(Math.abs(mappedBack.y - point.y) < 1e-8);
  }
}

test('fits negative scene bounds into an asymmetrically inset editor and round trips all corners', () => {
  const viewport = {x: 37, y: 19, width: 900, height: 600};
  const insets = {top: 31, right: 73, bottom: 47, left: 18};
  const bounds = {minX: -800, minY: -260, maxX: -120, maxY: 420};
  const result = fitSceneViewport({sceneBounds: [bounds], viewport, insets, zoomLimits: limits});
  assert.equal(result.status, 'fit');
  assert.equal(result.fits, true);
  assertBoundsMapInside(result, bounds, viewport, insets);
});

test('reports exact fits when floating point rounding puts the scaled edge just over the viewport', () => {
  const viewport = {x: 0, y: 0, width: 13.3, height: 1000};
  const bounds = {minX: 0, minY: 0, maxX: 0.7, maxY: 1};
  const result = fitSceneViewport({sceneBounds: [bounds], viewport,
    zoomLimits: {min: 1e-9, max: 1e9}});
  assert.equal(result.status, 'fit');
  assert.equal(result.fits, true);
  assertBoundsMapInside(result, bounds, viewport);
});

test('fits a selected subset and ignores unselected distant bounds', () => {
  const viewport = {x: 10, y: 20, width: 500, height: 300};
  const selectedBounds = {minX: -50, minY: 40, maxX: 150, maxY: 140};
  const result = fitSceneViewport({sceneBounds: [selectedBounds, {minX: 10000, minY: 10000, maxX: 11000, maxY: 11000}],
    selection: [0], viewport, zoomLimits: limits});
  assert.equal(result.status, 'fit');
  assertBoundsMapInside(result, selectedBounds, viewport);
});

test('handles a single point, horizontal line, and vertical line', () => {
  const viewport = {x: 0, y: 0, width: 320, height: 180};
  for (const bounds of [
    {minX: -12, minY: 40, maxX: -12, maxY: 40},
    {minX: -150, minY: 40, maxX: 250, maxY: 40},
    {minX: -12, minY: -200, maxX: -12, maxY: 300},
  ]) {
    const result = fitSceneViewport({sceneBounds: [bounds], viewport, zoomLimits: limits});
    assert.equal(result.fits, true);
    assertBoundsMapInside(result, bounds, viewport);
  }
});

test('reports empty selections and unusable viewports explicitly', () => {
  assert.deepEqual(fitSceneViewport({sceneBounds: [], viewport: {x: 0, y: 0, width: 100, height: 100}, zoomLimits: limits}),
    {status: 'empty-selection', camera: null, clamped: false, fits: false});
  assert.deepEqual(fitSceneViewport({sceneBounds: [{minX: 1, minY: 1, maxX: 2, maxY: 2}], selection: [],
    viewport: {x: 0, y: 0, width: 100, height: 100}, zoomLimits: limits}),
  {status: 'empty-selection', camera: null, clamped: false, fits: false});
  assert.deepEqual(fitSceneViewport({sceneBounds: [{minX: 1, minY: 1, maxX: 2, maxY: 2}],
    viewport: {x: 5, y: 7, width: 100, height: 50}, insets: {left: 50, right: 50}, zoomLimits: limits}),
  {status: 'unusable-viewport', camera: null, clamped: false, fits: false});
});

test('reports when a minimum zoom clamp prevents the scene from fitting', () => {
  const bounds = {minX: 0, minY: 0, maxX: 1000, maxY: 1000};
  const viewport = {x: 0, y: 0, width: 100, height: 100};
  const result = fitSceneViewport({sceneBounds: [bounds], viewport, zoomLimits: {min: 0.5, max: 2}});
  assert.equal(result.status, 'clamped');
  assert.equal(result.clamped, true);
  assert.equal(result.fits, false);
  const mappedCorner = clientForScene({x: bounds.maxX, y: bounds.maxY}, viewport, result.camera);
  assert.ok(mappedCorner.x > viewport.width || mappedCorner.y > viewport.height);
});

test('fits extreme aspect ratios and remains stable across repeated viewport fits', () => {
  const bounds = {minX: -1e6, minY: -0.5, maxX: 1e6, maxY: 0.5};
  const viewports = [
    {x: 10, y: 20, width: 1200, height: 700},
    {x: 40, y: 5, width: 320, height: 900},
    {x: 0, y: 0, width: 1500, height: 500},
  ];
  for (const viewport of viewports) {
    const result = fitSceneViewport({sceneBounds: [bounds], viewport, zoomLimits: {min: 0.00001, max: 8}});
    assert.equal(result.fits, true);
    assertBoundsMapInside(result, bounds, viewport);
  }
});

test('uses caller zoom limits and rejects malformed scene, selection, viewport, or limits', () => {
  const bounds = [{minX: 0, minY: 0, maxX: 10, maxY: 10}];
  const result = fitSceneViewport({sceneBounds: bounds, viewport: {x: 0, y: 0, width: 100, height: 100},
    zoomLimits: {min: 2, max: 3}});
  assert.equal(result.camera.zoom, 3);
  assert.equal(result.clamped, true);
  assert.equal(result.fits, true);
  assert.throws(() => fitSceneViewport({sceneBounds: bounds, viewport: {x: 0, y: 0, width: 100, height: 100}}), RangeError);
  assert.throws(() => fitSceneViewport({sceneBounds: [{minX: 2, minY: 0, maxX: 1, maxY: 1}], viewport: {}, zoomLimits: limits}), RangeError);
  assert.throws(() => fitSceneViewport({sceneBounds: bounds, selection: [1], viewport: {}, zoomLimits: limits}), RangeError);
  assert.throws(() => fitSceneViewport({sceneBounds: bounds, viewport: {width: 100, height: 100}, zoomLimits: {min: 0, max: 2}}), RangeError);
});
