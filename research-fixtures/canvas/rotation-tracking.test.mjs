import assert from 'node:assert/strict';
import {test} from 'node:test';
import {proposeRotationTracking} from './rotation-tracking.mjs';

const pivot = {x: 12, y: -8};
const deadZone = 2;

function sampleAt(angle, radius = 10, viewport = {scrollX: 0, scrollY: 0, zoom: 1},
  editorOffset = {x: 0, y: 0}) {
  const scene = {
    x: pivot.x + radius * Math.cos(angle),
    y: pivot.y + radius * Math.sin(angle),
  };
  return {
    clientAnchor: {
      x: editorOffset.x + (scene.x + viewport.scrollX) * viewport.zoom,
      y: editorOffset.y + (scene.y + viewport.scrollY) * viewport.zoom,
    },
    editorOffset,
    viewport,
  };
}

function track(angles, options = {}) {
  return proposeRotationTracking({
    pivot,
    deadZone,
    samples: angles.map((angle) => sampleAt(angle)),
    ...options,
  });
}

test('accumulates clockwise and counterclockwise changes across the negative horizontal axis', () => {
  const clockwise = track([2.8, 3.05, 3.3, 3.6]);
  const counterclockwise = track([-2.8, -3.05, -3.3, -3.6]);
  assert.ok(Math.abs(clockwise.angleRadians - 0.8) < 1e-12);
  assert.ok(Math.abs(counterclockwise.angleRadians + 0.8) < 1e-12);
  assert.equal(clockwise.status, 'tracking');
  assert.equal(clockwise.tentative, true);
});

test('tracks multiple revolutions without clamping the accumulated angle', () => {
  const angles = [0, 0.8, 2, 3.4, 4.8, 6.1, 7.2, 8.4, 9.5, 10.7, 12.1, 13.2];
  const result = track(angles);
  assert.ok(Math.abs(result.angleRadians - (angles.at(-1) - angles[0])) < 1e-12);
});

test('supports direction reversal after crossing the wrap boundary', () => {
  const result = track([2.9, 3.2, 3.5, 3.1, 2.8]);
  assert.ok(Math.abs(result.angleRadians - -0.1) < 1e-12);
});

test('maps each client sample through its own viewport and editor offset', () => {
  const observations = [
    sampleAt(2.9),
    sampleAt(3.2, 10, {scrollX: -23, scrollY: 7, zoom: 0.5}, {x: 180, y: 90}),
    sampleAt(3.5, 10, {scrollX: 31, scrollY: -12, zoom: 1.75}, {x: -40, y: 215}),
  ];
  const result = proposeRotationTracking({pivot, deadZone, samples: observations});
  assert.ok(Math.abs(result.angleRadians - 0.6) < 1e-12);
});

test('suppresses dead-zone observations and rebases on exit without a jump', () => {
  const samples = [
    sampleAt(0),
    sampleAt(1.2, 1),
    sampleAt(2.4, 1.5),
    sampleAt(2.8),
    sampleAt(3.1),
  ];
  const result = proposeRotationTracking({pivot, deadZone, samples});
  assert.ok(Math.abs(result.angleRadians - 0.3) < 1e-12);
  assert.equal(result.suppressedSamples, 2);
});

test('uses the first stable point as a baseline and returns zero accumulated angle', () => {
  const result = track([1.2]);
  assert.equal(result.angleRadians, 0);
  assert.equal(result.stableSamples, 1);
});

test('cancellation returns no tentative angle', () => {
  const result = proposeRotationTracking({pivot, deadZone, samples: [sampleAt(0)], cancelled: true});
  assert.deepEqual(result, {status: 'cancelled', tentative: false, angleRadians: null,
    stableSamples: 0, suppressedSamples: 0});
});

test('documents the exact half-turn tie as a positive pi increment', () => {
  const result = track([0, Math.PI]);
  assert.ok(Math.abs(result.angleRadians - Math.PI) < 1e-12);
});

test('rejects malformed pivots, dead zones, samples and viewport observations', () => {
  const valid = {pivot, deadZone, samples: [sampleAt(0), sampleAt(0.2)]};
  for (const input of [
    null,
    {...valid, pivot: {x: NaN, y: 0}},
    {...valid, deadZone: -1},
    {...valid, deadZone: Infinity},
    {...valid, samples: []},
    {...valid, samples: [sampleAt(0), null]},
    {...valid, samples: [sampleAt(0), {...sampleAt(0.2), viewport: {scrollX: 0, scrollY: 0, zoom: 0}}]},
    {...valid, samples: [sampleAt(0), {...sampleAt(0.2), clientAnchor: {x: Infinity, y: 0}}]},
  ]) assert.throws(() => proposeRotationTracking(input), RangeError);
});
