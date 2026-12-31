import assert from 'node:assert/strict';
import test from 'node:test';
import { compareStrokeSelfContact } from './scene-stroke-self-contact.mjs';

const stroke = (...pairs) => pairs.map(([x, y]) => ({ x, y }));
const compare = (a, b = a, maxComparisons = 100) =>
  compareStrokeSelfContact(a, b, { maxComparisons });
const eight = stroke([0, 0], [4, 4], [0, 4], [4, 0], [0, 0]);
const line = stroke([0, 0], [4, 0]);
const touch = { kind: 'touch', visits: [0, 1] };
const crossing = { kind: 'crossing', visits: [0, 1] };

test('a closed figure eight keeps its crossing through resampling and duplicate positions', () => {
  const sampled = stroke([0, 0], [2, 2], [2, 2], [4, 4], [0, 4], [2, 2], [4, 0], [0, 0], [0, 0]);
  sampled[2].pressure = 0.9;
  const before = structuredClone(sampled);
  const result = compare(eight, sampled);
  assert.equal(result.status, 'same');
  assert.deepEqual(result.original, { closed: true, events: [crossing] });
  assert.deepEqual(result.preview, result.original);
  assert.deepEqual(sampled, before);
  assert.equal(compare(eight, eight.toReversed()).status, 'same');
});

test('removing a small loop changes topology even when both paths stay open', () => {
  const loop = stroke([0, 0], [1, 0], [1.002, 0.002], [1, 0.002], [1.002, 0], [4, 0]);
  const result = compare(loop, line);
  assert.equal(result.status, 'changed');
  assert.deepEqual(result.original.events, [crossing]);
  assert.deepEqual(result.preview.events, []);
  assert.equal(compare(line, loop).status, 'changed');
});

test('ordinary corners and the closing seam are silent, but closure itself matters', () => {
  const open = stroke([0, 0], [4, 0], [4, 4], [0, 4]);
  const result = compare(open, [...open, open[0]]);
  assert.equal(result.status, 'changed');
  assert.deepEqual(result.original, { closed: false, events: [] });
  assert.deepEqual(result.preview, { closed: true, events: [] });
});

test('a vertex landing on a segment counts once, including a repeated closing vertex', () => {
  const kiss = stroke([0, 0], [4, 0], [4, 2], [2, 0], [0, 2]);
  const seam = stroke([0, 0], [2, 0], [1, 2], [0, 0], [-2, 0], [-1, -2], [0, 0]);
  for (const path of [kiss, seam, kiss.slice(0, -1)]) {
    assert.deepEqual(compare(path).original.events, [{ kind: 'touch', visits: [0, 1] }]);
  }
});

test('a bend through a segment crosses once while a bend on the same side touches', () => {
  const bend = y => stroke([0, 0], [4, 0], [4, 2], [2, 0], [1, y], [-1, 0]);
  for (const [a, b] of [[bend(2), bend(-2)], [bend(2).toReversed(), bend(-2).toReversed()]]) {
    const result = compare(a, b, 20);
    assert.equal(result.status, 'changed');
    assert.deepEqual(result.original.events, [touch]);
    assert.deepEqual(result.preview.events, [crossing]);
  }
});

test('a closed seam uses the final and first segments for one crossing or touch', () => {
  const loop = last => stroke([0, 0], [2, 2], [-2, 2], [2, -2], last, [0, 0]);
  const result = compare(loop([-2, -2]), loop([1, 0]), 20);
  assert.equal(result.status, 'changed');
  assert.deepEqual(result.original, { closed: true, events: [crossing] });
  assert.deepEqual(result.preview, { closed: true, events: [touch] });
});

test('two bends cross only when their four rays alternate', () => {
  const bends = end => stroke([-3, 0], [0, 0], [1, 3], [3, 1], [0, 0], end);
  const result = compare(bends([0, 2]), bends([-1, -2]));
  assert.equal(result.status, 'changed');
  assert.deepEqual(result.original.events, [crossing]);
  assert.deepEqual(result.preview.events, [touch]);
});

test('a collinear gap, shared endpoint and shared interval are distinct', () => {
  const approach = x => stroke([0, 0], [4, 0], [4, 4], [6, 4], [6, 0], [x, 0]);
  const gap = compare(approach(5), approach(4));
  assert.equal(gap.status, 'changed');
  assert.deepEqual(gap.original.events, []);
  assert.deepEqual(gap.preview.events, [{ kind: 'touch', visits: [0, 1] }]);
  const interval = compare(approach(4), approach(3));
  assert.equal(interval.status, 'changed');
  assert.deepEqual(interval.preview.events, [{ kind: 'backtrack', visits: [0, 1, 2, 3] }]);
});

test('a third visit to the end of a retrace retains both independent touches', () => {
  const path = stroke([0, 0], [4, 0], [1, 0], [1, 2], [2, 2], [1, 0]);
  assert.deepEqual(compare(path).original.events, [
    { kind: 'backtrack', visits: [0, 1, 1, 2] },
    { kind: 'touch', visits: [0, 3] },
    { kind: 'touch', visits: [2, 3] },
  ]);
});

test('a third visit at a retrace endpoint can cross one pass and touch the other', () => {
  const path = stroke([0, 0], [4, 0], [1, 0], [1, 2], [0, 2], [1, 0], [1, -2]);
  assert.deepEqual(compare(path).original.events, [
    { kind: 'backtrack', visits: [0, 1, 1, 2] },
    { kind: 'crossing', visits: [0, 3] },
    { kind: 'touch', visits: [2, 3] },
  ]);
});

test('arbitrarily close points on opposite sides of a segment remain distinguishable', () => {
  const approach = y => stroke([0, 0], [4, 0], [4, 2], [2, y]);
  const result = compare(approach(1e-15), approach(-1e-15));
  assert.equal(result.status, 'changed');
  assert.deepEqual(result.original.events, []);
  assert.deepEqual(result.preview.events, [crossing]);
  assert.equal(compare(approach(0), approach(1e-15)).status, 'changed');
});

test('positive-length adjacent backtracking survives resampling, even across the seam', () => {
  const turn = stroke([0, 0], [4, 0], [1, 0]);
  const sampled = stroke([0, 0], [2, 0], [4, 0], [4, 0], [3, 0], [1, 0]);
  const result = compare(turn, sampled);
  assert.equal(result.status, 'same');
  assert.deepEqual(result.original.events, [{ kind: 'backtrack', visits: [0, 1, 1, 2] }]);
  assert.equal(compare(turn, line).status, 'changed');
  const seam = stroke([0, 0], [4, 0], [4, 2], [2, 0], [0, 0]);
  assert.deepEqual(compare(seam).original.events.map(e => e.kind), ['backtrack']);
  const outAndBack = stroke([0, 0], [0, 3], [0, 0]);
  assert.deepEqual(compare(outAndBack).original.events.map(e => e.kind), ['backtrack']);
});

test('nonadjacent overlaps distinguish retracing from revisiting in the same direction', () => {
  const base = stroke([0, 0], [0, 6], [3, 6]);
  const reverse = [...base, ...stroke([0, 4], [0, 2])];
  const forward = [...base, ...stroke([0, 2], [0, 4])];
  const result = compare(reverse, forward);
  assert.equal(result.status, 'changed');
  assert.deepEqual(result.original.events, [{ kind: 'backtrack', visits: [0, 1, 2, 3] }]);
  assert.deepEqual(result.preview.events, [{ kind: 'overlap', visits: [0, 1, 2, 3] }]);
});

test('encounter order along one segment distinguishes interleaved and nested crossings', () => {
  const weave = (a, b) => stroke([0, 0], [10, 0], [10, -3], [a, -3], [a, 2], [b, 2], [b, -1]);
  const result = compare(weave(2, 8), weave(8, 2));
  assert.equal(result.status, 'changed');
  assert.deepEqual(result.original.events.map(e => e.visits), [[0, 2], [1, 3]]);
  assert.deepEqual(result.preview.events.map(e => e.visits), [[0, 3], [1, 2]]);
  for (const path of [result.original, result.preview]) {
    assert.deepEqual(path.events.map(e => e.kind), ['crossing', 'crossing']);
  }
});

test('reversal changes the order of asymmetric contact types', () => {
  const path = stroke([0, 0], [2, 2], [0, 2], [2, 0], [6, 0], [6, 2], [4, 0]);
  const result = compare(path, path.toReversed());
  assert.equal(result.status, 'changed');
  assert.deepEqual(result.original.events.map(e => e.kind), ['crossing', 'touch']);
  assert.deepEqual(result.preview.events.map(e => e.kind), ['touch', 'crossing']);
});

test('both traces share one pair budget, with no partial result at exhaustion', () => {
  const exhausted = { status: 'indeterminate', reason: 'comparison-limit' };
  assert.deepEqual(compare(eight, eight, 11), exhausted);
  assert.deepEqual(compare(eight, line, 5), exhausted);
  assert.deepEqual(compare(line, eight, 0), exhausted);
  assert.equal(compare(line, line, 0).status, 'same');
  const exact = compare(eight, eight, 12);
  assert.equal(exact.status, 'same');
  assert.equal(exact.comparisons, 12);
  const dense = Array.from({ length: 2048 }, (_, i) => ({ x: i, y: i % 2 }));
  assert.deepEqual(compare(line, dense, Number.MAX_SAFE_INTEGER), exhausted);
});

test('raw sample bounds apply before duplicate removal and malformed traces fail safely', () => {
  assert.deepEqual(compare(line, Array(2049).fill(line[0])), {
    status: 'indeterminate', reason: 'sample-limit',
  });
  for (const bad of [null, [], Array(2), [null], [{ x: NaN, y: 0 }], [{ x: 1, y: Infinity }],
    [{ x: 1000001, y: 0 }], [{ x: '0', y: 0 }], [{ x: Number.MIN_VALUE, y: 0 }]]) {
    assert.deepEqual(compare(eight, bad), { status: 'indeterminate', reason: 'invalid-geometry' });
  }
  const dot = stroke([0, 0], [0, 0]);
  assert.deepEqual(compare(dot).original, { closed: false, events: [] });
});

test('a nonnegative safe integer budget is mandatory', () => {
  const invalid = [-1, 1.5, Infinity, '10', 2 ** 53].map(maxComparisons => ({ maxComparisons }));
  for (const options of [undefined, null, {}, ...invalid]) {
    assert.deepEqual(compareStrokeSelfContact(line, line, options),
      { status: 'indeterminate', reason: 'invalid-budget' });
  }
});
