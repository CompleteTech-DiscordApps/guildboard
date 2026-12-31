import assert from 'node:assert/strict';
import test from 'node:test';
import { previewPathVertexEdit } from './path-anchors.mjs';
import { projectPathInsertionPoint } from './path-projection.mjs';

const viewport = { editorOffset: { x: 0, y: 0 }, scrollX: 0, scrollY: 0, zoom: 1 };
function path(id, points, overrides = {}) {
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return {
    id, type: 'line', x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y,
    angle: 0, points: points.map(({ x: px, y: py }) => ({ x: px - x, y: py - y })),
    startBinding: null, endBinding: null, customData: { keep: true }, ...overrides,
  };
}

test('projects onto the nearest finite segment and returns scene coordinates', () => {
  const result = projectPathInsertionPoint([
    path('far', [{ x: 0, y: 20 }, { x: 20, y: 20 }]),
    path('near', [{ x: 0, y: 0 }, { x: 20, y: 0 }]),
  ], { x: 7, y: 2 }, viewport, 3);
  assert.deepEqual(result, { supported: true, insertion: {
    pathId: 'near', segmentIndex: 0, fraction: 0.35, scenePoint: { x: 7, y: 0 }, distancePixels: 2,
  } });
});

test('crossing ties use path id then segment index, independent of input order', () => {
  const paths = [path('z', [{ x: 0, y: 5 }, { x: 10, y: 5 }]), path('a', [{ x: 5, y: 0 }, { x: 5, y: 10 }])];
  for (const ordered of [paths, [...paths].reverse()]) {
    const result = projectPathInsertionPoint(ordered, { x: 5, y: 5 }, viewport, 0);
    assert.equal(result.insertion.pathId, 'a');
    assert.equal(result.insertion.segmentIndex, 0);
    assert.equal(result.insertion.fraction, 0.5);
  }
});

test('skips endpoint projections and zero-length repeated-vertex segments', () => {
  const repeated = path('repeat', [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }]);
  assert.equal(projectPathInsertionPoint([repeated], { x: 0, y: 0 }, viewport, 0).insertion, null);
  const result = projectPathInsertionPoint([repeated], { x: 5, y: 1 }, viewport, 1);
  assert.equal(result.insertion.segmentIndex, 1);
  assert.equal(result.insertion.fraction, 0.5);
});

test('uses path-anchors origin and rotation conventions and previews the insertion', () => {
  const rotated = path('rotated', [{ x: 0, y: 0 }, { x: 20, y: 0 }], {
    x: 10, y: 20, width: 20, height: 0, points: [{ x: 0, y: 0 }, { x: 20, y: 0 }], angle: Math.PI / 2,
  });
  const result = projectPathInsertionPoint([rotated], { x: 20, y: 20 }, viewport, 0);
  assert.equal(result.supported, true);
  assert.equal(result.insertion.pathId, 'rotated');
  assert.ok(Math.abs(result.insertion.scenePoint.x - 20) < 1e-9);
  assert.ok(Math.abs(result.insertion.scenePoint.y - 20) < 1e-9);
  const preview = previewPathVertexEdit(rotated, {
    kind: 'insert', index: result.insertion.segmentIndex + 1, point: result.insertion.scenePoint,
  });
  assert.equal(preview.supported, true);
  assert.equal(preview.element.points.length, 3);
  assert.equal(rotated.points.length, 2);
});

test('pixel tolerance and viewport zoom work at extreme scales', () => {
  const line = path('scaled', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
  const zoomed = { ...viewport, zoom: 1e6 };
  const hit = projectPathInsertionPoint([line], { x: 5e6, y: 4 }, zoomed, 4);
  assert.equal(hit.insertion.fraction, 0.5);
  assert.equal(hit.insertion.distancePixels, 4);
  assert.equal(projectPathInsertionPoint([line], { x: 50, y: 2 }, viewport, 1).insertion, null);
});

test('rejects malformed geometry, viewport values and exhausted point budgets', () => {
  const valid = path('valid', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
  assert.deepEqual(projectPathInsertionPoint([path('bad', [{ x: 0, y: 0 }, { x: NaN, y: 1 }])],
    { x: 5, y: 0 }, viewport, 1), { supported: false, reason: 'invalid-geometry' });
  assert.deepEqual(projectPathInsertionPoint([valid], { x: 1, y: 1 }, { ...viewport, zoom: 0 }, 1),
    { supported: false, reason: 'invalid-input' });
  assert.deepEqual(projectPathInsertionPoint([valid], { x: 1, y: 1 }, viewport, 1, { maxPointsPerPath: 1 }),
    { supported: false, reason: 'invalid-point-limit' });
  const larger = path('larger', [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }]);
  assert.deepEqual(projectPathInsertionPoint([valid, larger], { x: 1, y: 1 }, viewport, 1,
    { maxTotalPoints: 4 }), { supported: false, reason: 'point-limit-exceeded' });
});

test('ignores bound connectors and leaves source data unchanged', () => {
  const bound = path('bound', [{ x: 0, y: 0 }, { x: 10, y: 0 }], { endBinding: { elementId: 'box' } });
  const source = path('source', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
  const snapshot = structuredClone(source);
  assert.equal(projectPathInsertionPoint([bound], { x: 5, y: 0 }, viewport, 0).insertion, null);
  assert.equal(projectPathInsertionPoint([source], { x: 5, y: 0 }, viewport, 0).insertion.pathId, 'source');
  assert.deepEqual(source, snapshot);
});
