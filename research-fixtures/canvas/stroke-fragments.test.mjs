import assert from 'node:assert/strict';
import test from 'node:test';
import { previewStrokeFragments } from './stroke-fragments.mjs';

const eraser = { x: 0, y: 0, radius: 1 };
const p = (x, y = 0, pressure) => pressure === undefined ? { x, y } : { x, y, pressure };

function fragmentsOf(result, count) {
  assert.equal(result.status, 'fragments');
  assert.equal(result.fragments.length, count);
  for (const run of result.fragments) {
    assert.ok(run.length >= 2, 'surviving runs contain at least two samples');
    for (let i = 1; i < run.length; i++) {
      assert.notDeepEqual([run[i - 1].x, run[i - 1].y], [run[i].x, run[i].y], 'no zero-length segment');
    }
  }
  return result.fragments;
}

test('splits a through stroke at both circle crossings in source order', () => {
  const runs = fragmentsOf(previewStrokeFragments([p(-2), p(2)], eraser), 2);
  assert.deepEqual(runs, [[p(-2), p(-1)], [p(1), p(2)]]);
});

test('interpolates supplied numeric sample attributes at cuts', () => {
  const runs = fragmentsOf(previewStrokeFragments([p(-2, 0, 0), p(2, 0, 1)], eraser), 2);
  assert.deepEqual(runs[0][1], p(-1, 0, 0.25));
  assert.deepEqual(runs[1][0], p(1, 0, 0.75));
});

test('treats grazing contact as untouched and retains the tangent vertex', () => {
  const input = [p(-2, 1), p(0, 1), p(2, 1)];
  const result = previewStrokeFragments(input, eraser);
  assert.equal(result.status, 'untouched');
  assert.deepEqual(result.fragments, [input]);
});

test('removes repeated points without zero-length artefacts', () => {
  const runs = fragmentsOf(previewStrokeFragments([p(-2), p(-2), p(0), p(2), p(2)], eraser), 2);
  assert.deepEqual(runs, [[p(-2), p(-1)], [p(1), p(2)]]);
});

test('joins surviving runs in source order across multiple reentries', () => {
  const runs = fragmentsOf(previewStrokeFragments([p(-3), p(-1), p(1), p(3), p(1), p(-1), p(-3)], eraser), 3);
  assert.deepEqual(runs.map((run) => [run[0], run.at(-1)]), [
    [p(-3), p(-1)], [p(1), p(1)], [p(-1), p(-3)],
  ]);
});

test('distinguishes a single outside dot from a dot erased inside', () => {
  const outside = [p(2, 0, 0.6)];
  const untouched = previewStrokeFragments(outside, eraser);
  assert.equal(untouched.status, 'untouched');
  assert.deepEqual(untouched.fragments, [outside]);
  const erased = previewStrokeFragments([p(0, 0, 0.6)], eraser);
  assert.equal(erased.status, 'erased');
  assert.deepEqual(erased.fragments, []);
});

test('distinguishes wholly outside from wholly erased strokes', () => {
  const outside = [p(2), p(3)];
  const untouched = previewStrokeFragments(outside, eraser);
  assert.equal(untouched.status, 'untouched');
  assert.deepEqual(untouched.fragments, [outside]);
  const erased = previewStrokeFragments([p(-0.5), p(0.5)], eraser);
  assert.equal(erased.status, 'erased');
  assert.deepEqual(erased.fragments, []);
});

test('returns unsupported for malformed samples and eraser geometry', () => {
  for (const [samples, circle] of [
    [[p(0), { x: NaN, y: 1 }], eraser],
    [[p(0), p(1)], { x: 0, y: 0, radius: -1 }],
    [[], eraser],
  ]) {
    const result = previewStrokeFragments(samples, circle);
    assert.equal(result.status, 'unsupported');
    assert.deepEqual(result.fragments, []);
    assert.equal(typeof result.reason, 'string');
  }
});

test('fragment budget exhaustion is atomic and returns no partial geometry', () => {
  const result = previewStrokeFragments([p(-3), p(-1), p(1), p(3), p(1), p(-1), p(-3)], eraser, { maxFragments: 2 });
  assert.deepEqual(result, { status: 'unsupported', reason: 'fragment-budget-exceeded', fragments: [] });
});
