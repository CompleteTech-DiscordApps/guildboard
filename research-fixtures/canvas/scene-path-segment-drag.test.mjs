import assert from 'node:assert/strict';
import test from 'node:test';
import { beginScenePathSegmentDrag } from './scene-path-segment-drag.mjs';

const path = (overrides = {}) => ({
  id: 'path-a', type: 'line', x: 10, y: 20, width: 20, height: 10, angle: 0,
  points: [{ x: 0, y: 0 }, { x: 10, y: 5 }, { x: 20, y: 10 }],
  startBinding: null, endBinding: null, customData: { kept: true },
  ...overrides,
});

// Independent projection of the serialized local points into scene/world space.
function worldVertices(element) {
  const cx = element.x + element.width / 2;
  const cy = element.y + element.height / 2;
  const c = Math.cos(element.angle);
  const s = Math.sin(element.angle);
  return element.points.map(({ x, y }) => ({
    x: cx + c * (element.x + x - cx) - s * (element.y + y - cy),
    y: cy + s * (element.x + x - cx) + c * (element.y + y - cy),
  }));
}

function closePoints(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((p, i) => {
    assert.ok(Math.abs(p.x - expected[i].x) < 1e-8, `x at ${i}: ${p.x} != ${expected[i].x}`);
    assert.ok(Math.abs(p.y - expected[i].y) < 1e-8, `y at ${i}: ${p.y} != ${expected[i].y}`);
  });
}

test('moves both interior segment endpoints by one scene delta and preserves all other vertices', () => {
  const original = path();
  const before = worldVertices(original);
  const drag = beginScenePathSegmentDrag(original, 1);
  const delta = { x: 7, y: -3 };
  const preview = drag.preview(delta);

  assert.equal(preview.supported, true);
  closePoints(worldVertices(preview.element), [before[0],
    { x: before[1].x + delta.x, y: before[1].y + delta.y },
    { x: before[2].x + delta.x, y: before[2].y + delta.y }]);
  assert.deepEqual(worldVertices(original), before);
  assert.equal(preview.element.customData.kept, true);
});

test('supports a true interior segment with a fixed vertex on either side', () => {
  const original = path({ points: [{ x: 0, y: 0 }, { x: 8, y: 3 }, { x: 14, y: 12 }, { x: 25, y: 8 }], width: 25, height: 12 });
  const before = worldVertices(original);
  const delta = { x: -4, y: 9 };
  const result = beginScenePathSegmentDrag(original, 1).preview(delta);
  assert.equal(result.supported, true);
  closePoints(worldVertices(result.element), [before[0],
    { x: before[1].x + delta.x, y: before[1].y + delta.y },
    { x: before[2].x + delta.x, y: before[2].y + delta.y }, before[3]]);
});

test('terminal segment drags on horizontal and vertical paths preserve the other endpoint', () => {
  for (const vertices of [
    [{ x: 2, y: 4 }, { x: 12, y: 4 }, { x: 22, y: 4 }],
    [{ x: 2, y: 4 }, { x: 2, y: 14 }, { x: 2, y: 24 }],
  ]) {
    const original = path({ x: 0, y: 0, width: 20, height: 20, points: vertices });
    const before = worldVertices(original);
    const delta = { x: 3, y: -6 };
    const result = beginScenePathSegmentDrag(original, 0).preview(delta);
    assert.equal(result.supported, true);
    closePoints(worldVertices(result.element), [
      { x: before[0].x + delta.x, y: before[0].y + delta.y },
      { x: before[1].x + delta.x, y: before[1].y + delta.y }, before[2],
    ]);
  }
});

test('rotated path rebasing preserves expected world vertices when bounds change', () => {
  const original = path({ angle: Math.PI / 4, width: 20, height: 10,
    points: [{ x: 0, y: 0 }, { x: 10, y: 4 }, { x: 20, y: 10 }] });
  const before = worldVertices(original);
  const delta = { x: 5, y: 11 };
  const result = beginScenePathSegmentDrag(original, 0).preview(delta);
  assert.equal(result.supported, true);
  closePoints(worldVertices(result.element), [
    { x: before[0].x + delta.x, y: before[0].y + delta.y },
    { x: before[1].x + delta.x, y: before[1].y + delta.y }, before[2],
  ]);
  assert.notDeepEqual([result.element.x, result.element.y, result.element.width, result.element.height],
    [original.x, original.y, original.width, original.height]);
});

test('each repeated sample is computed from the original and zero movement is identity geometry', () => {
  const original = path({ angle: 0.31 });
  const before = worldVertices(original);
  const drag = beginScenePathSegmentDrag(original, 0);
  const first = drag.preview({ x: 4, y: 8 });
  const second = drag.preview({ x: -2, y: 3 });
  const repeated = drag.preview({ x: 4, y: 8 });
  assert.deepEqual(repeated, first);
  closePoints(worldVertices(second.element), [
    { x: before[0].x - 2, y: before[0].y + 3 },
    { x: before[1].x - 2, y: before[1].y + 3 }, before[2],
  ]);
  const zero = drag.preview({ x: 0, y: 0 });
  assert.equal(zero.supported, true);
  closePoints(worldVertices(zero.element), before);
});

test('captures source geometry, metadata and point limit for every sample', () => {
  const source = path({ x: 0, y: 0, height: 0,
    points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }] });
  const options = { maxPoints: 3 };
  const before = worldVertices(source);
  const drag = beginScenePathSegmentDrag(source, 0, options);
  const first = drag.preview({ x: 2, y: 3 });
  assert.equal(first.supported, true);

  source.points[2].y = 50;
  source.x = 100;
  source.width = 200;
  source.angle = 1;
  source.startBinding = { elementId: 'other' };
  source.customData.kept = false;
  options.maxPoints = 2;
  const zero = drag.preview({ x: 0, y: 0 });
  assert.equal(zero.supported, true);
  closePoints(worldVertices(zero.element), before);
  assert.equal(zero.element.customData.kept, true);
  assert.equal(zero.element.startBinding, null);
  assert.deepEqual(drag.preview({ x: 2, y: 3 }), first);
  zero.element.customData.kept = false;
  assert.deepEqual(drag.preview({ x: 2, y: 3 }), first);
});

test('cancel discards a preview and never changes the source', () => {
  const original = path({ angle: -0.2 });
  const snapshot = structuredClone(original);
  const drag = beginScenePathSegmentDrag(original, 1);
  assert.equal(drag.preview({ x: 20, y: 30 }).supported, true);
  assert.deepEqual(drag.cancel(), { supported: false, cancelled: true, element: null });
  assert.deepEqual(original, snapshot);
});

test('unsupported bindings, invalid segment indices, point limits and nonfinite values refuse the whole preview', () => {
  assert.deepEqual(beginScenePathSegmentDrag(path({ startBinding: { elementId: 'x' } }), 0),
    { supported: false, reason: 'bindings-unsupported' });
  for (const index of [-1, 2, 0.5, NaN]) {
    assert.deepEqual(beginScenePathSegmentDrag(path(), index),
      { supported: false, reason: 'invalid-index' });
  }
  assert.deepEqual(beginScenePathSegmentDrag(path({ points: Array.from({ length: 4 }, (_, i) => ({ x: i, y: i })) }), 0,
    { maxPoints: 3 }), { supported: false, reason: 'point-limit-exceeded' });
  const drag = beginScenePathSegmentDrag(path(), 0);
  assert.deepEqual(drag.preview({ x: Infinity, y: 2 }), { supported: false, reason: 'invalid-delta' });
  const overflowing = beginScenePathSegmentDrag(path({ x: Number.MAX_VALUE, width: 0, height: 0,
    points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }] }), 0);
  assert.deepEqual(overflowing.preview({ x: Number.MAX_VALUE, y: 0 }),
    { supported: false, reason: 'invalid-geometry' });
});
