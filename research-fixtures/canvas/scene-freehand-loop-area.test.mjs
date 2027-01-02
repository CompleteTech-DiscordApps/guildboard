import assert from 'node:assert/strict';
import test from 'node:test';
import { measureFreehandLoopArea } from './scene-freehand-loop-area.mjs';

const stroke = (...pairs) => pairs.map(([x, y]) => ({ x, y }));
const measure = (samples, closureTolerance = 0, maxComparisons) =>
  measureFreehandLoopArea(samples, { closureTolerance, maxComparisons });
const rectangle = stroke([0, 0], [6, 0], [6, 4], [0, 4], [0, 0]);

function withoutArea(result, status) {
  assert.equal(result.status, status);
  assert.equal(Object.hasOwn(result, 'signedArea'), false);
  assert.equal(Object.hasOwn(result, 'centroid'), false);
}

test('clockwise in downward-y scene coordinates has positive area, reversed has negative', () => {
  const clockwise = measure(rectangle);
  assert.deepEqual(clockwise, {
    status: 'simple', endpointGap: 0, traceLength: 20, perimeter: 20, comparisons: 6,
    signedArea: 24, centroid: { x: 3, y: 2 },
  });
  assert.deepEqual(measure(rectangle.toReversed()), { ...clockwise, signedArea: -24 });
});

test('a concave outline uses area weights for its centroid', () => {
  const shape = stroke([0, 0], [4, 0], [4, 1], [1, 1], [1, 3], [0, 3], [0, 0]);
  const result = measure(shape);
  assert.equal(result.status, 'simple');
  assert.equal(result.signedArea, 6);
  assert.deepEqual(result.centroid, { x: 1.5, y: 1 });
  assert.equal(result.perimeter, 14);
});

test('the tolerance includes equality and joins the actual endpoints without snapping', () => {
  const trace = stroke([0, 0], [6, 0], [6, 4], [3, 4]);
  const before = structuredClone(trace);
  const open = measure(trace, 5 - 4 * Number.EPSILON, 0);
  withoutArea(open, 'open');
  assert.equal(open.endpointGap, 5);
  assert.equal(open.traceLength, 13);
  assert.equal(open.perimeter, 13);
  assert.equal(open.comparisons, 0);
  const loop = measure(trace, 5);
  assert.equal(loop.status, 'simple');
  assert.equal(loop.endpointGap, 5);
  assert.equal(loop.traceLength, 13);
  assert.equal(loop.perimeter, 18);
  assert.equal(loop.signedArea, 18);
  assert.deepEqual(loop.centroid, { x: 11 / 3, y: 16 / 9 });
  assert.deepEqual(measure(trace.toReversed(), 5), { ...loop, signedArea: -18 });
  assert.deepEqual(trace, before);
});

test('a gap just beyond tolerance stays open even when its displayed length rounds down', () => {
  const trace = stroke([0, 0], [3, 0], [3, 2], [1, 2 ** -40]);
  withoutArea(measure(trace, 1), 'open');
  assert.equal(measure(trace, 1 + Number.EPSILON).status, 'simple');
});

test('the smallest coordinate step is a real gap, even with a subnormal tolerance', () => {
  const step = 2 ** -128;
  const trace = stroke([0, 0], [step, 0], [step, step], [0, step]);
  const open = measure(trace, Number.MIN_VALUE);
  withoutArea(open, 'open');
  assert.equal(open.endpointGap, step);
  const loop = measure(trace, step);
  assert.equal(loop.signedArea, step * step);
  assert.deepEqual(loop.centroid, { x: step / 2, y: step / 2 });
  assert.deepEqual(measure(trace, Number.MAX_VALUE), loop);
});

test('repeated endpoint and interior samples keep their distinct pressures and positions', () => {
  const samples = stroke([0, 0], [0, 0], [6, 0], [6, 0], [6, 4], [0, 4], [0, 0], [0, 0]);
  samples.forEach((sample, i) => {
    if (i !== 2) sample.pressure = i / 7;
    Object.freeze(sample);
  });
  Object.freeze(samples);
  const before = structuredClone(samples);
  assert.deepEqual(measure(samples), measure(rectangle));
  withoutArea(measure(samples, 0, 5), 'incomplete');
  assert.deepEqual(samples, before);
});

test('small fractional loops retain area and centroid far from the origin', () => {
  const x = 1e12;
  const y = -1e12;
  const moved = stroke([x, y], [x + 0.5, y], [x + 0.5, y + 0.25], [x, y + 0.25], [x, y]);
  const loop = measure(moved);
  assert.equal(loop.signedArea, 0.125);
  assert.deepEqual(loop.centroid, { x: x + 0.25, y: y + 0.125 });
  assert.equal(loop.perimeter, 1.5);
});

test('a large first moment does not round away a representable centroid', () => {
  const x = 1e14;
  const y = -1e14;
  const box = stroke([x, y], [x + 3, y], [x + 3, y + 7], [x, y + 7], [x, y]);
  for (const trace of [box, box.toReversed()]) {
    assert.deepEqual(measure(trace).centroid, { x: x + 1.5, y: y + 3.5 });
  }
});

test('a thin parallelogram keeps its exact center in either direction', () => {
  const t = 2 ** -53;
  const center = { x: 0.7, y: 0.75 };
  const loop = [[2, 1], [3, 2], [-2, -1], [-3, -2], [2, 1]].map(([i, j]) =>
    ({ x: center.x + i * t, y: center.y + j * t }));
  for (const trace of [loop, loop.toReversed()]) {
    assert.deepEqual(measure(trace).centroid, center);
  }
});

test('halfway centroid coordinates round to the even neighbor on either side of zero', () => {
  const t = 2 ** -53;
  const x = 0.7;
  const y = -0.75 - t;
  const box = stroke([x, y], [x + t, y], [x + t, y - t], [x, y - t], [x, y]);
  for (const trace of [box, box.toReversed()]) {
    assert.deepEqual(measure(trace).centroid, { x, y: y - t });
  }
});

test('short subdivisions still contribute to the measured length after a long edge', () => {
  const width = 1e12;
  const side = Array.from({ length: 1025 }, (_, i) => ({ x: width, y: i / 65536 }));
  const trace = [...stroke([0, 0]), ...side, ...stroke([0, 1 / 64], [0, 0])];
  const result = measure(trace, 0, 6);
  assert.equal(result.traceLength, 2 * width + 1 / 32);
  assert.equal(result.perimeter, result.traceLength);
  assert.equal(result.signedArea, width / 64);
});

test('a straight stroke and its gap agree with or without a final unit subdivision', () => {
  const m = Number.MAX_SAFE_INTEGER;
  const line = stroke([-3, 0], [m, 0]);
  const split = stroke([-3, 0], [m - 1, 0], [m, 0]);
  for (const trace of [line, split, split.toReversed()]) {
    const result = measure(trace);
    withoutArea(result, 'open');
    assert.equal(result.endpointGap, m + 3);
    assert.equal(result.traceLength, m + 3);
    assert.equal(result.perimeter, m + 3);
  }
});

test('subdividing the long sides of a rectangle preserves its perimeter', () => {
  const m = Number.MAX_SAFE_INTEGER;
  const box = stroke([-2, 0], [m, 0], [m, 1], [-2, 1], [-2, 0]);
  const split = stroke([-2, 0], [0, 0], [m, 0], [m, 1], [0, 1], [-2, 1], [-2, 0]);
  for (const trace of [box, split]) {
    const result = measure(trace);
    assert.equal(result.status, 'simple');
    assert.equal(result.traceLength, 2 * (m + 3));
    assert.equal(result.perimeter, 2 * (m + 3));
  }
});

test('a closing gap contributes its full length even when the reported gap rounds down', () => {
  const m = Number.MAX_SAFE_INTEGER;
  const trace = stroke([-2, 0], [-2, 0.5], [0, 0.5], [m, 0.5], [m, 0]);
  const loop = measure(trace, m + 3);
  assert.equal(loop.status, 'simple');
  assert.equal(loop.endpointGap, 2 ** 53);
  assert.equal(loop.traceLength, 2 ** 53 + 2);
  // The exact perimeter is 2^54 + 3, one unit below the nearest double.
  assert.equal(loop.perimeter, 2 ** 54 + 4);
});

test('short diagonal subdivisions are summed before rounding their square roots', () => {
  const t = 2 ** -128;
  const trace = stroke([0, 0], [t, t], [2 * t, 2 * t], [3 * t, 3 * t]);
  const result = measure(trace);
  assert.equal(result.endpointGap, Math.sqrt(18) * t);
  assert.equal(result.traceLength, result.endpointGap);
});

test('a one-tick rise puts a long diagonal just above a rounding midpoint', () => {
  const m = Number.MAX_SAFE_INTEGER;
  const trace = stroke([-2, 0], [m, 2 ** -128]);
  const result = measure(trace);
  // The horizontal span alone is halfway between 2^53 and 2^53 + 2.
  assert.equal(result.endpointGap, 2 ** 53 + 2);
  assert.equal(result.traceLength, result.endpointGap);
});

test('nearly parallel edges with a unit determinant still bound a triangle', () => {
  const m = 2 ** 32;
  const loop = measure(stroke([0, 0], [m, m - 1], [m + 1, m], [0, 0]));
  assert.equal(loop.signedArea, 0.5);
  assert.deepEqual(loop.centroid, { x: (2 * m + 1) / 3, y: (2 * m - 1) / 3 });
});

test('forward collinear runs including the seam do not consume extra pair budget', () => {
  const samples = stroke([3, 0], [4, 0], [6, 0], [6, 2], [6, 4], [0, 4], [0, 0], [3, 0]);
  assert.deepEqual(measure(samples, 0, 6), measure(rectangle));
});

test('stationary, out-and-back and wholly collinear loops are degenerate', () => {
  for (const samples of [
    stroke([1, 1]), stroke([1, 1], [1, 1]), stroke([0, 0], [3, 4], [0, 0]),
    stroke([0, 0], [2, 2], [4, 4], [1, 1], [3, 3], [0, 0]),
  ]) {
    const result = measure(samples, 0, 0);
    withoutArea(result, 'degenerate');
    assert.equal(result.comparisons, 0);
  }
  assert.equal(measure(stroke([0, 0], [3, 4]), 5).perimeter, 10);
});

test('a bow tie is ambiguous even when the signed lobes would cancel', () => {
  const bow = stroke([0, 0], [4, 4], [0, 4], [4, 0], [0, 0]);
  withoutArea(measure(bow), 'ambiguous');
  withoutArea(measure(bow, 0, 5), 'incomplete');
});

test('the closing edge alone can introduce a crossing or a seam overlap', () => {
  const crossed = stroke([0, 0], [4, 0], [0, 4], [3, 4]);
  withoutArea(measure(crossed, 4.99), 'open');
  for (const path of [crossed, crossed.toReversed()]) {
    const result = measure(path, 5);
    withoutArea(result, 'ambiguous');
    assert.equal(result.endpointGap, 5);
    assert.equal(result.perimeter, result.traceLength + 5);
  }
  withoutArea(measure(stroke([0, 0], [4, 0], [4, 3], [2, 0]), 2), 'ambiguous');
});

test('nonadjacent visits, retracing and overlapping segments prevent a simple loop', () => {
  for (const samples of [
    stroke([0, 0], [3, 0], [0, 3], [0, 0], [-3, 0], [0, -3], [0, 0]),
    stroke([0, 0], [4, 0], [1, 0], [1, 3], [0, 3], [0, 0]),
    stroke([0, 0], [4, 0], [4, 2], [3, 0], [1, 0], [0, 2], [0, 0]),
  ]) withoutArea(measure(samples), 'ambiguous');
});

test('a near miss differs from a vertex touch and a crossing, independent of closure tolerance', () => {
  const notch = y => stroke([0, 0], [4, 0], [4, 3], [2, y], [0, 3], [0, 0]);
  assert.equal(measure(notch(1e-15), 1).status, 'simple');
  withoutArea(measure(notch(0), 1), 'ambiguous');
  withoutArea(measure(notch(-1e-15), 1), 'ambiguous');
});

test('disjoint collinear edges stay separate across a narrow gap', () => {
  const recess = x => stroke([0, 0], [2, 0], [2, 1], [x, 1], [x, 0], [4, 0], [4, 3], [0, 3], [0, 0]);
  assert.equal(measure(recess(2 + 2 * Number.EPSILON)).status, 'simple');
  withoutArea(measure(recess(2)), 'ambiguous');
  withoutArea(measure(recess(1)), 'ambiguous');
});

test('pair exhaustion preserves linear measurements and never returns a partial area', () => {
  const result = measure(rectangle, 0, 5);
  withoutArea(result, 'incomplete');
  assert.equal(result.reason, 'comparison-limit');
  assert.equal(result.comparisons, 0);
  assert.equal(result.requiredComparisons, 6);
  assert.equal(result.perimeter, 20);
  assert.equal(result.endpointGap, 0);
  assert.equal(measure(rectangle, 0, 6).status, 'simple');
  const dense = Array.from({ length: 363 }, (_, x) => ({ x, y: x * x }));
  const capped = measure([...dense, dense[0]], 0, Number.MAX_SAFE_INTEGER);
  withoutArea(capped, 'incomplete');
  assert.equal(capped.reason, 'comparison-limit');
  assert.equal(capped.requiredComparisons, 363 * 362 / 2);
  assert.equal(capped.comparisons, 0);
});

test('raw counts are bounded before reading coordinates or dropping duplicate samples', () => {
  const atLimit = Array(2048).fill(rectangle[0]);
  withoutArea(measure(atLimit), 'degenerate');
  const over = Array(2049);
  Object.defineProperty(over, 0, { get() { assert.fail('read past the raw sample limit'); } });
  assert.deepEqual(measure(over), { status: 'incomplete', reason: 'sample-limit' });
});

test('malformed geometry, tolerances and budgets fail explicitly', () => {
  for (const bad of [null, [], Array(2), [null], [{ x: '1', y: 0 }], [{ x: 0, y: NaN }],
    [{ x: Infinity, y: 0 }], [{ x: Number.MIN_VALUE, y: 0 }], [{ x: 2 ** 53, y: 0 }]]) {
    assert.deepEqual(measure(bad), { status: 'invalid', reason: 'invalid-geometry' });
  }
  for (const closureTolerance of [undefined, null, -1, '0', NaN, Infinity]) {
    assert.deepEqual(measureFreehandLoopArea(rectangle, { closureTolerance }),
      { status: 'invalid', reason: 'invalid-tolerance' });
  }
  for (const budget of [-1, 0.5, '10', Infinity, 2 ** 53, null]) {
    assert.deepEqual(measure(rectangle, 0, budget), { status: 'invalid', reason: 'invalid-budget' });
  }
});
