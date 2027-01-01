import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateStrokeJoinExtents } from './scene-stroke-join-extents.mjs';

const points = (...pairs) => pairs.map(([x, y]) => ({ x, y }));
const estimate = (path, join = 'miter', miterLimit = 4, width = 2) =>
  estimateStrokeJoinExtents(path, { width, join, miterLimit });

test('straight continuations and right angles have hand-derived finite extents', () => {
  const straight = estimate(points([0, 0], [10, 0], [20, 0]));
  assert.equal(straight.status, 'ok');
  assert.deepEqual(straight.bounds, { left: 0, top: -1, right: 20, bottom: 1 });
  assert.deepEqual(straight.naiveBounds, { left: -1, top: -1, right: 21, bottom: 1 });
  assert.deepEqual(straight.excess, { left: 0, top: 0, right: 0, bottom: 0 });

  const rightAngle = estimate(points([0, 0], [10, 0], [10, 10]));
  assert.deepEqual(rightAngle.bounds, { left: 0, top: -1, right: 11, bottom: 10 });
  assert.equal(rightAngle.joins[0].miterRatio, Math.SQRT2);
});

test('explicit bevel and round joins stay within naive half-width padding', () => {
  const path = points([0, 0], [10, 0], [1, 0.2]);
  for (const join of ['bevel', 'round']) {
    const result = estimate(path, join, 4);
    assert.equal(result.status, 'ok');
    assert.equal(result.requestedJoin, join);
    assert.equal(result.joins[0].effectiveJoin, join);
    assert.ok(Object.values(result.bounds).every(Number.isFinite));
    for (const side of ['left', 'top', 'right', 'bottom']) {
      assert.ok(result.excess[side] <= 1e-12, `${join} exceeds on ${side}`);
    }
  }
});

test('acute miter protrusion is measured and the limit falls back on the correct side', () => {
  const path = points([0, 0], [10, 0], [0.15192246987792, 1.7364817766693]);
  const unlimited = estimate(path, 'miter', 20);
  assert.equal(unlimited.joins[0].effectiveJoin, 'miter');
  assert.ok(unlimited.excess.right > 10);
  assert.ok(unlimited.bounds.right > unlimited.naiveBounds.right + 10);

  const ratio = unlimited.joins[0].miterRatio;
  const below = estimate(path, 'miter', ratio - 1e-8);
  const above = estimate(path, 'miter', ratio + 1e-8);
  assert.equal(below.joins[0].effectiveJoin, 'bevel');
  assert.equal(above.joins[0].effectiveJoin, 'miter');
  assert.ok(below.bounds.right <= below.naiveBounds.right + 1e-12);
});

test('repeated vertices collapse and almost reversed edges remain finite', () => {
  const path = points([0, 0], [10, 0], [10, 0], [0.001, 0.1], [0.001, 0.1]);
  const result = estimate(path, 'miter', 1000);
  assert.equal(result.status, 'ok');
  assert.equal(result.joins.length, 1);
  assert.ok(Object.values(result.bounds).every(Number.isFinite));
  assert.ok(result.joins[0].miterRatio > 10);
});

test('mirroring a path mirrors its bounds and preserves join ratios', () => {
  const path = points([0, 0], [10, 0], [8, 1]);
  const mirror = path.map(({ x, y }) => ({ x: -x, y }));
  const original = estimate(path, 'miter', 10);
  const reflected = estimate(mirror, 'miter', 10);
  assert.equal(reflected.joins[0].miterRatio, original.joins[0].miterRatio);
  assert.ok(Math.abs(reflected.bounds.left + original.bounds.right) < 1e-12);
  assert.ok(Math.abs(reflected.bounds.right + original.bounds.left) < 1e-12);
  assert.equal(reflected.bounds.top, original.bounds.top);
  assert.equal(reflected.bounds.bottom, original.bounds.bottom);
});

test('invalid inputs and overflow return finite-safe indeterminate results', () => {
  for (const [path, options] of [
    [[], { width: 2, join: 'miter', miterLimit: 4 }],
    [points([0, 0], [0, 0]), { width: 2, join: 'miter', miterLimit: 4 }],
    [points([0, 0], [1, 0]), { width: 0, join: 'miter', miterLimit: 4 }],
    [points([0, 0], [1, 0]), { width: 2, join: 'unknown', miterLimit: 4 }],
    [points([0, 0], [1, 0]), { width: 2, join: 'miter', miterLimit: 0.9 }],
    [points([0, 0], [Infinity, 0]), { width: 2, join: 'round', miterLimit: 4 }],
  ]) {
    const result = estimateStrokeJoinExtents(path, options);
    assert.equal(result.status, 'indeterminate');
    assert.equal(result.bounds, undefined);
  }
});
