import assert from 'node:assert/strict';
import test from 'node:test';
import {createPressureResampler, resamplePressure} from './pressure-resampling.mjs';

const sample = (x, y, pressure = null) => ({x, y, pressure});
const make = (spacing, options = {}) => createPressureResampler({spacing, ...options});

function resampleChunks(samples, spacing, sizes, options) {
  const resampler = make(spacing, options);
  const output = [];
  let offset = 0;
  for (const size of sizes) {
    output.push(...resampler.push(samples.slice(offset, offset + size)));
    offset += size;
  }
  output.push(...resampler.push(samples.slice(offset)));
  output.push(...resampler.finish());
  return output;
}

test('interpolates position and pressure at requested scene spacing', () => {
  assert.deepEqual(resamplePressure([
    sample(0, 0, 0), sample(10, 0, 1),
  ], 2.5), [
    sample(0, 0, 0), sample(2.5, 0, 0.25), sample(5, 0, 0.5),
    sample(7.5, 0, 0.75), sample(10, 0, 1),
  ]);
});

test('retains deliberate zero and marks unavailable pressure as null', () => {
  assert.deepEqual(resamplePressure([
    sample(0, 0, 0), sample(2, 0),
  ], 1), [sample(0, 0, 0), sample(1, 0), sample(2, 0)]);
});

test('carries residual distance across segments and retains the terminal sample', () => {
  const result = resamplePressure([
    sample(0, 0, 0), sample(1, 0, 0.2), sample(1, 1, 0.4),
  ], 1.5);
  assert.deepEqual(result.map(({x, y}) => ({x, y})), [
    {x: 0, y: 0}, {x: 1, y: 0.5}, {x: 1, y: 1},
  ]);
  assert.ok(Math.abs(result[1].pressure - 0.3) < 1e-12);
});

test('is invariant to arbitrary input chunk boundaries', () => {
  const trace = [
    sample(0, 0, 0), sample(2, 0, 0.2), sample(2, 0, 0.7),
    sample(2, 3, 1), sample(5, 3), sample(8, 3, 0),
  ];
  const expected = resamplePressure(trace, 1.25);
  for (let first = 1; first < trace.length; first += 1) {
    for (let second = first + 1; second < trace.length; second += 1) {
      assert.deepEqual(resampleChunks(trace, 1.25, [first, second - first]), expected);
    }
  }
});

test('emits stationary pressure changes without changing distance residual', () => {
  const result = resamplePressure([
    sample(0, 0, 0.1), sample(0, 0, 0), sample(0, 0, 0.2), sample(2, 0, 1),
  ], 1);
  assert.deepEqual(result.map(({x, y}) => ({x, y})), [
    {x: 0, y: 0}, {x: 0, y: 0}, {x: 0, y: 0}, {x: 1, y: 0}, {x: 2, y: 0},
  ]);
  assert.deepEqual(result.slice(0, 3).map(({pressure}) => pressure), [0.1, 0, 0.2]);
  assert.ok(Math.abs(result[3].pressure - 0.6) < 1e-12);
  assert.equal(result[4].pressure, 1);
});

test('handles sharp turns and coincident coordinates deterministically', () => {
  const trace = [sample(0, 0, 0), sample(2, 0, 0.4), sample(2, 0, 0.6), sample(2, 2, 1)];
  assert.deepEqual(resamplePressure(trace, 1), [
    sample(0, 0, 0), sample(1, 0, 0.2), sample(2, 0, 0.4),
    sample(2, 0, 0.6), sample(2, 1, 0.8), sample(2, 2, 1),
  ]);
});

test('rejects invalid spacing, coordinates, pressure and oversized batches', () => {
  for (const spacing of [0, -1, NaN, Infinity, '1']) {
    assert.throws(() => make(spacing), RangeError);
  }
  for (const bad of [
    sample(NaN, 0), sample(0, Infinity), sample(0, 0, -0.01),
    sample(0, 0, 1.01), sample(0, 0, NaN), null,
  ]) assert.throws(() => resamplePressure([bad], 1));
  assert.throws(() => make(1, {maxInputSamples: 1}).push([sample(0, 0), sample(1, 0)]), RangeError);
});

test('bounds total input across chunks without changing state on refusal', () => {
  const resampler = make(1, {maxTotalInputSamples: 2});
  assert.deepEqual(resampler.push([sample(0, 0)]), [sample(0, 0)]);
  assert.throws(() => resampler.push([sample(0, 0), sample(0, 0)]), RangeError);
  assert.deepEqual(resampler.push([sample(1, 0)]), [sample(1, 0)]);
});

test('checks output bounds before producing an excessive result and leaves state unchanged', () => {
  const resampler = make(0.001, {maxOutputPoints: 5});
  assert.throws(() => resampler.push([sample(0, 0), sample(1, 0)]), RangeError);
  assert.deepEqual(resampler.push([sample(3, 4)]), [sample(3, 4)]);
  assert.deepEqual(resampler.finish(), []);
});

test('rejects coordinate-distance overflow before allocating output', () => {
  const resampler = make(1, {maxCoordinate: Number.MAX_VALUE, maxOutputPoints: 10});
  assert.throws(() => resampler.push([
    sample(-Number.MAX_VALUE, 0), sample(Number.MAX_VALUE, 0),
  ]), RangeError);
  assert.deepEqual(resampler.push([sample(0, 0)]), [sample(0, 0)]);
});

test('finish is idempotent and emits an already-spaced endpoint only once', () => {
  const resampler = make(1);
  assert.deepEqual(resampler.push([sample(0, 0), sample(1, 0)]), [sample(0, 0), sample(1, 0)]);
  assert.deepEqual(resampler.finish(), []);
  assert.deepEqual(resampler.finish(), []);
});

test('rejects use after finish and rejects malformed chunk containers', () => {
  const resampler = make(1);
  assert.throws(() => resampler.push({}), TypeError);
  resampler.finish();
  assert.throws(() => resampler.push([sample(0, 0)]), Error);
});


test('returned points do not let callers mutate retained resampler state', () => {
  const resampler = make(2);
  const first = resampler.push([sample(0, 0), sample(1, 0)]);
  first[0].x = 99;
  assert.deepEqual(resampler.push([sample(2, 0)]), [sample(2, 0)]);
  assert.deepEqual(resampler.finish(), []);
});
