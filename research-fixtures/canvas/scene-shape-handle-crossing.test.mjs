import assert from 'node:assert/strict';
import test from 'node:test';
import { observeSceneShapeHandleCrossing } from './scene-shape-handle-crossing.mjs';

const rotate = (point, angle) => ({
  x: Math.cos(angle) * point.x - Math.sin(angle) * point.y,
  y: Math.sin(angle) * point.x + Math.cos(angle) * point.y,
});

function rectangleFromAnchor(anchor, xRange, yRange, rotationRadians = 0) {
  const localCenter = { x: (xRange[0] + xRange[1]) / 2, y: (yRange[0] + yRange[1]) / 2 };
  const offset = rotate(localCenter, rotationRadians);
  const width = xRange[1] - xRange[0];
  const height = yRange[1] - yRange[0];
  return {
    x: anchor.x + offset.x - width / 2,
    y: anchor.y + offset.y - height / 2,
    width,
    height,
    rotationRadians,
  };
}

const baseline = { x: -5, y: -3, width: 10, height: 6, rotationRadians: 0 };
const anchor = { x: 0, y: 0 };
const cornerSample = (x, y, angle = 0) => rectangleFromAnchor(anchor,
  [Math.min(0, x), Math.max(0, x)], [Math.min(0, y), Math.max(0, y)], angle);

test('corner handle records side reestablishment and crossing on both axes', () => {
  const result = observeSceneShapeHandleCrossing({
    baseline, fixedAnchor: anchor, handle: 'se',
    samples: [cornerSample(8, 5), cornerSample(-4, 3), cornerSample(-4, -2)],
  });
  assert.deepEqual(result.trace.map(({ side, crossing }) => ({ side, crossing })), [
    { side: { x: 'positive', y: 'positive' }, crossing: { x: 'reestablished', y: 'reestablished' } },
    { side: { x: 'negative', y: 'positive' }, crossing: { x: 'crossed', y: 'none' } },
    { side: { x: 'negative', y: 'negative' }, crossing: { x: 'none', y: 'crossed' } },
  ]);
  assert.deepEqual(result.discontinuities.map(({ index, kind, axes }) => ({ index, kind, axes })), [
    { index: 1, kind: 'axis-crossing', axes: ['x'] },
    { index: 2, kind: 'axis-crossing', axes: ['y'] },
  ]);
});

test('simultaneous corner crossing reports both axes at one sample', () => {
  const result = observeSceneShapeHandleCrossing({
    baseline, fixedAnchor: anchor, handle: 'se',
    samples: [cornerSample(6, 4), cornerSample(-2, -3)],
  });
  assert.deepEqual(result.discontinuities, [{ index: 1, kind: 'axis-crossing', axes: ['x', 'y'] }]);
});

test('repeated exact zero samples remain ambiguous until a nonzero side is observed', () => {
  const result = observeSceneShapeHandleCrossing({
    baseline, fixedAnchor: anchor, handle: 'se',
    samples: [cornerSample(4, 3), cornerSample(0, 0), cornerSample(0, 0), cornerSample(-2, -1)],
  });
  assert.deepEqual(result.trace.map(({ crossing }) => crossing), [
    { x: 'reestablished', y: 'reestablished' },
    { x: 'ambiguous', y: 'ambiguous' },
    { x: 'ambiguous', y: 'ambiguous' },
    { x: 'crossed', y: 'crossed' },
  ]);
});

test('side handle tracks only its resize axis and keeps the tangent anchored', () => {
  const result = observeSceneShapeHandleCrossing({
    baseline, fixedAnchor: { x: 0, y: 0 }, handle: 'e',
    samples: [rectangleFromAnchor(anchor, [0, 7], [-3, 3]), rectangleFromAnchor(anchor, [-2, 0], [-3, 3])],
  });
  assert.deepEqual(result.trace[1].side, { x: 'negative', y: 'zero' });
  assert.deepEqual(result.trace[1].crossing, { x: 'crossed', y: 'ambiguous' });
  assert.ok(result.trace.every(({ anchorDisplacement }) => anchorDisplacement.distance < 1e-9));
});

test('nonzero rotation projects fractional samples onto baseline axes in scene units', () => {
  const angle = 0.63;
  const rotatedBaseline = { ...baseline, rotationRadians: angle };
  const rotatedAnchor = { x: 12.25, y: -7.5 };
  const sample = (x, y) => rectangleFromAnchor(rotatedAnchor,
    [Math.min(0, x), Math.max(0, x)], [Math.min(0, y), Math.max(0, y)], angle);
  const result = observeSceneShapeHandleCrossing({
    baseline: rotatedBaseline, fixedAnchor: rotatedAnchor, handle: 'se',
    samples: [sample(2.5, 1.25), sample(-0.75, -2.125)],
  });
  assert.ok(Math.abs(result.trace[0].projected.x - 2.5) < 1e-10);
  assert.ok(Math.abs(result.trace[0].projected.y - 1.25) < 1e-10);
  assert.equal(result.trace[1].crossing.x, 'crossed');
  assert.equal(result.trace[1].crossing.y, 'crossed');
  assert.ok(result.trace.every(({ anchorDisplacement }) => anchorDisplacement.distance < 1e-9));
});

test('anchor displacement is measured in scene units and reported as a discontinuity', () => {
  const moved = rectangleFromAnchor(anchor, [2, 8], [1, 5]);
  const result = observeSceneShapeHandleCrossing({
    baseline, fixedAnchor: anchor, handle: 'se', samples: [moved],
  });
  assert.deepEqual(result.trace[0].anchorDisplacement, { x: 2, y: 1, distance: Math.sqrt(5) });
  assert.deepEqual(result.discontinuities, [{
    index: 0,
    kind: 'anchor-displacement',
    anchorDisplacement: { x: 2, y: 1, distance: Math.sqrt(5) },
  }]);
});

test('missing and invalid samples break side continuity instead of implying a crossing', () => {
  const result = observeSceneShapeHandleCrossing({
    baseline, fixedAnchor: anchor, handle: 'se',
    samples: [cornerSample(4, 3), null, cornerSample(-2, -1), { ...cornerSample(3, 2), width: NaN }, cornerSample(-1, 1)],
  });
  assert.deepEqual(result.trace.map(({ crossing }) => crossing), [
    { x: 'reestablished', y: 'reestablished' },
    { x: 'unknown', y: 'unknown' },
    { x: 'reestablished', y: 'reestablished' },
    { x: 'unknown', y: 'unknown' },
    { x: 'reestablished', y: 'reestablished' },
  ]);
  assert.deepEqual(result.discontinuities.filter(({ kind }) => kind.includes('sample')).map(({ index, kind }) => ({ index, kind })), [
    { index: 1, kind: 'missing-sample' },
    { index: 3, kind: 'invalid-sample' },
  ]);

  const sparse = [cornerSample(2, 1)];
  sparse.length = 2;
  const sparseResult = observeSceneShapeHandleCrossing({ baseline, fixedAnchor: anchor, handle: 'se', samples: sparse });
  assert.deepEqual(sparseResult.discontinuities, [{ index: 1, kind: 'missing-sample' }]);
});

test('frozen inputs are not changed and invalid observer setup is rejected', () => {
  const frozenBaseline = Object.freeze({ ...baseline });
  const frozenAnchor = Object.freeze({ ...anchor });
  const sample = Object.freeze(cornerSample(3.5, 2.25));
  const before = JSON.stringify([frozenBaseline, frozenAnchor, sample]);
  const result = observeSceneShapeHandleCrossing({
    baseline: frozenBaseline, fixedAnchor: frozenAnchor, handle: 'se', samples: Object.freeze([sample]),
  });
  assert.equal(result.trace.length, 1);
  assert.equal(JSON.stringify([frozenBaseline, frozenAnchor, sample]), before);
  assert.throws(() => observeSceneShapeHandleCrossing({ baseline, fixedAnchor: anchor, handle: 'center', samples: [] }), TypeError);
  assert.throws(() => observeSceneShapeHandleCrossing({ baseline, fixedAnchor: anchor, handle: 'se', samples: {} }), TypeError);
});
