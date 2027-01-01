import assert from 'node:assert/strict';
import {test} from 'node:test';
import {calibrateCanvasCoordinates} from './scene-coordinate-calibration.mjs';

const pointers = [{x: 91.25, y: 73.5}, {x: 132.75, y: 105.125}];
const viewports = [
  {scrollX: -20.5, scrollY: 31.25, zoom: 0.75},
  {scrollX: -20.5, scrollY: 31.25, zoom: 0.75},
];

function measurement(bitmap) {
  return {revision: 4, rect: {left: 37.25, top: 19.5, width: 200.5, height: 120.25}, bitmap};
}

function assertPointClose(actual, expected) {
  assert.ok(Math.abs(actual.x - expected.x) < 1e-12);
  assert.ok(Math.abs(actual.y - expected.y) < 1e-12);
}

test('one CSS client gesture maps to identical scene points at different bitmap resolutions', () => {
  const low = calibrateCanvasCoordinates({measurement: measurement({width: 301, height: 181}),
    currentRevision: 4, viewportObservations: viewports, pointerLocations: pointers,
    renderedClientPositions: [{x: 87.5, y: 57.25}]});
  const high = calibrateCanvasCoordinates({measurement: measurement({width: 601, height: 361}),
    currentRevision: 4, viewportObservations: viewports, pointerLocations: pointers,
    renderedClientPositions: [{x: 87.5, y: 57.25}]});
  assert.equal(low.available, true);
  assert.equal(high.available, true);
  assert.deepEqual(low.scenePoints, high.scenePoints);
  assertPointClose(low.bitmapPixels[0], {x: 301 * (50.25 / 200.5), y: 181 * (37.75 / 120.25)});
  assertPointClose(high.bitmapPixels[0], {x: 601 * (50.25 / 200.5), y: 361 * (37.75 / 120.25)});
  assert.notDeepEqual(low.bitmapPixels, high.bitmapPixels);
  assert.notEqual(low.bitmapScale.x, low.bitmapScale.y);
});

test('bitmap pixels and CSS client coordinates are distinct units', () => {
  const calibrated = calibrateCanvasCoordinates({measurement: measurement({width: 401, height: 241}),
    currentRevision: 4, viewportObservations: [viewports[0]], pointerLocations: [pointers[0]],
    renderedClientPositions: [{x: 137.5, y: 69.5}]});
  const mistakenlyScaledClientPoint = {
    x: pointers[0].x * calibrated.bitmapScale.x,
    y: pointers[0].y * calibrated.bitmapScale.y,
  };
  const mistaken = calibrateCanvasCoordinates({measurement: measurement({width: 401, height: 241}),
    currentRevision: 4, viewportObservations: [viewports[0]], pointerLocations: [mistakenlyScaledClientPoint],
    renderedClientPositions: []});
  assert.equal(calibrated.available, true);
  assert.equal(mistaken.available, true);
  assert.notDeepEqual(mistaken.scenePoints[0][0], calibrated.scenePoints[0][0]);
  assertPointClose(calibrated.bitmapPixels[0], {x: 401 * (100.25 / 200.5), y: 241 * (50 / 120.25)});
});

test('returns explicit unavailable results for zero and stale surfaces', () => {
  const base = {currentRevision: 4, viewportObservations: viewports, pointerLocations: pointers,
    renderedClientPositions: []};
  assert.deepEqual(calibrateCanvasCoordinates({...base,
    measurement: {...measurement({width: 301, height: 181}), rect: {...measurement({width: 301, height: 181}).rect, width: 0}}}),
  {available: false, reason: 'zero-surface'});
  assert.deepEqual(calibrateCanvasCoordinates({...base, measurement: measurement({width: 0, height: 181})}),
    {available: false, reason: 'zero-surface'});
  assert.deepEqual(calibrateCanvasCoordinates({...base, currentRevision: 5,
    measurement: measurement({width: 301, height: 181})}),
  {available: false, reason: 'stale-measurement', measuredRevision: 4, currentRevision: 5});
});

test('returns unavailable when arithmetic overflows to a nonfinite intermediate', () => {
  const result = calibrateCanvasCoordinates({
    measurement: {revision: 4, rect: {left: 0, top: 0, width: Number.MIN_VALUE, height: 1},
      bitmap: {width: Number.MAX_VALUE, height: 1}},
    currentRevision: 4, viewportObservations: [{scrollX: 0, scrollY: 0, zoom: 1}],
    pointerLocations: [{x: 1, y: 1}], renderedClientPositions: [],
  });
  assert.deepEqual(result, {available: false, reason: 'nonfinite-intermediate'});
});
