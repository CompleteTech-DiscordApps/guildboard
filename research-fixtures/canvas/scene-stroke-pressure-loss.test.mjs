import assert from 'node:assert/strict';
import test from 'node:test';
import { measureStrokePressureLoss } from './scene-stroke-pressure-loss.mjs';

const point = (x, pressure, y = 0) => ({ x, y, pressure });
const measure = (original, candidate) => measureStrokePressureLoss(original, candidate);

test('a straight stroke can lose an interior pressure peak with zero geometric error', () => {
  const result = measure(
    [point(0, 0), point(5, 1), point(10, 0)],
    [point(0, 0), point(10, 0)],
  );
  assert.equal(result.status, 'complete');
  assert.equal(result.maxDeviation, 1);
  assert.equal(result.location, 0.5);
  assert.deepEqual(result.breakpoints, [0, 0.5, 1]);
});

test('equivalent linear subdivisions compare identically at combined breakpoints', () => {
  const result = measure(
    [point(0, 0), point(10, 1)],
    [point(0, 0), point(2.5, 0.25), point(7.5, 0.75), point(10, 1)],
  );
  assert.equal(result.status, 'complete');
  assert.equal(result.maxDeviation, 0);
  assert.equal(result.location, 0);
  assert.deepEqual(result.breakpoints, [0, 0.25, 0.75, 1]);
});

test('reversed gradients report the larger endpoint deviation', () => {
  const result = measure([point(0, 0), point(10, 1)], [point(0, 1), point(10, 0)]);
  assert.equal(result.maxDeviation, 1);
  assert.equal(result.location, 0);
});

test('explicit zero pressure is evidence and remains distinct from a missing value', () => {
  const zero = measure([point(0, 0), point(10, 0)], [point(0, 0), point(10, 0)]);
  assert.equal(zero.status, 'complete');
  assert.equal(zero.maxDeviation, 0);
  const missing = measure([point(0, 0), point(10, 0)], [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
  assert.equal(missing.status, 'incomplete');
  assert.equal(missing.maxDeviation, null);
  assert.deepEqual(missing.lackingEvidence, [{ start: 0, end: 1 }]);
});

test('missing pressure marks just the normalized intervals without evidence', () => {
  const result = measure(
    [point(0, 0), point(5, 0.5), point(10, 1)],
    [point(0, 0), { x: 5, y: 0 }, point(10, 1)],
  );
  assert.equal(result.maxDeviation, null);
  assert.deepEqual(result.lackingEvidence, [{ start: 0, end: 0.5 }, { start: 0.5, end: 1 }]);
});

test('pressure changes at repeated coordinates are reported as ambiguous locations', () => {
  const result = measure(
    [point(0, 0), point(5, 0.2), point(5, 0.8), point(10, 1)],
    [point(0, 0), point(10, 1)],
  );
  assert.equal(result.status, 'incomplete');
  assert.deepEqual(result.ambiguousChanges, [{
    trace: 'original', location: 0.5, sampleIndices: [1, 2], pressures: [0.2, 0.8],
  }]);
  assert.ok(Math.abs(result.maxDeviation - 0.3) < 1e-12);
  assert.equal(result.location, 0.5);
  assert.deepEqual(result.lackingEvidence, []);
});

test('stationary strokes compare only when pressure is uniquely constant', () => {
  const same = measure([point(2, 0), point(2, 0)], [point(9, 0), point(9, 0), point(9, 0)]);
  assert.equal(same.status, 'complete');
  assert.equal(same.maxDeviation, 0);
  assert.equal(same.location, 0);
  const different = measure([point(2, 0)], [point(9, 0.75)]);
  assert.equal(different.maxDeviation, 0.75);
  assert.equal(different.location, 0);
  const varying = measure([point(2, 0), point(2, 1)], [point(9, 0), point(9, 0)]);
  assert.equal(varying.status, 'incomplete');
  assert.equal(varying.maxDeviation, null);
  assert.equal(varying.ambiguousChanges.length, 1);
});

test('malformed traces, pressures, and excessive sample counts are bounded', () => {
  for (const invalid of [null, [], [null], [point(NaN, 0)], [point(1_000_001, 0)],
    [{ x: 0, y: 0, pressure: undefined }], [point(0, -0.01)], [point(0, 1.01)], [point(0, Infinity)]]) {
    assert.deepEqual(measure([point(0, 0), point(1, 1)], invalid), {
      status: 'invalid', reason: 'invalid-input',
    });
  }
  const dense = Array.from({ length: 2049 }, (_, x) => point(x, 0.5));
  assert.deepEqual(measure([point(0, 0), point(1, 1)], dense), {
    status: 'incomplete', reason: 'sample-limit',
  });
});

test('repeated-coordinate runs retain missing and differing pressure evidence', () => {
  const flat = [point(0, 1), point(10, 1)];
  for (const [original, candidate, trace] of [
    [[point(0, 0), { x: 0, y: 0 }, point(0, 1), point(10, 1)], flat, 'original'],
    [flat, [point(0, 1), { x: 0, y: 0 }, point(0, 1), point(10, 1)], 'candidate'],
  ]) {
    const result = measure(original, candidate);
    assert.equal(result.status, 'incomplete');
    assert.ok(result.lackingEvidence.some(e => e.trace === trace && e.start === 0 && e.end === 0));
    if (trace === 'original') assert.deepEqual(result.ambiguousChanges, [{
      trace, location: 0, sampleIndices: [0, 2], pressures: [0, 1],
    }]);
  }
  const middle = measure([point(0, 1), point(5, 1), { x: 5, y: 0 }, point(5, 1), point(10, 1)], flat);
  assert.equal(middle.status, 'incomplete');
  assert.ok(middle.lackingEvidence.some(e => e.start === 0.5 && e.end === 0.5));
});

test('positive lengths lost to floating-point normalization are incomplete', () => {
  const trace = [point(1_000_000, 0), point(0, 0), point(1e-12, 1), point(2e-12, 0)];
  const flat = [point(1_000_000, 0), point(2e-12, 0)];
  for (const [a, b] of [[trace, flat], [flat, trace]]) {
    assert.deepEqual(measure(a, b), { status: 'incomplete', reason: 'arc-length-resolution' });
  }
});

test('adjacent representable breakpoints retain interval evidence', () => {
  const near = 0.5000000000000001;
  const result = measure(
    [point(0, 0), point(0.5, 0), { x: near, y: 0 }, point(1, 0)],
    [point(0, 0), point(1, 0)],
  );
  assert.equal(result.status, 'incomplete');
  assert.deepEqual(result.lackingEvidence, [{ start: 0.5, end: near }, { start: near, end: 1 }]);
});
