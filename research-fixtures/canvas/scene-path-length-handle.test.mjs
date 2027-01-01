import assert from 'node:assert/strict';
import test from 'node:test';
import { beginScenePathLengthHandle } from './scene-path-length-handle.mjs';
import { previewPathVertexEdit } from './path-anchors.mjs';

const path = (overrides = {}) => ({
  id: 'length-path', type: 'line', x: 12, y: -7, width: 20, height: 11, angle: 0,
  points: [{ x: 0, y: 0 }, { x: 8, y: 3 }, { x: 20, y: 11 }],
  startBinding: null, endBinding: null, ...overrides,
});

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

function closePoints(actual, expected, epsilon = 1e-8) {
  assert.equal(actual.length, expected.length);
  actual.forEach((point, i) => {
    assert.ok(Math.abs(point.x - expected[i].x) <= epsilon, `x at ${i}: ${point.x} != ${expected[i].x}`);
    assert.ok(Math.abs(point.y - expected[i].y) <= epsilon, `y at ${i}: ${point.y} != ${expected[i].y}`);
  });
}

function assertLengthAndDirection(actual, anchor, endpoint, length) {
  const oldDx = endpoint.x - anchor.x;
  const oldDy = endpoint.y - anchor.y;
  const oldLength = Math.hypot(oldDx, oldDy);
  const nextDx = actual.x - anchor.x;
  const nextDy = actual.y - anchor.y;
  assert.ok(Math.abs(Math.hypot(nextDx, nextDy) - length) < 1e-8);
  assert.ok(Math.abs(nextDx / length - oldDx / oldLength) < 1e-8);
  assert.ok(Math.abs(nextDy / length - oldDy / oldLength) < 1e-8);
}

test('resizes either terminal segment of rotated line and arrow paths with the adjacent vertex fixed', () => {
  for (const type of ['line', 'arrow']) {
    for (const end of ['start', 'end']) {
      const original = path({ type, angle: 0.73 });
      const before = worldVertices(original);
      const terminal = end === 'start' ? 0 : before.length - 1;
      const anchorIndex = end === 'start' ? 1 : before.length - 2;
      const result = beginScenePathLengthHandle(original, end).preview(13.5);
      assert.equal(result.supported, true);
      const after = worldVertices(result.element);
      closePoints([after[anchorIndex]], [before[anchorIndex]]);
      for (let i = 0; i < before.length; i++) {
        if (i !== terminal) closePoints([after[i]], [before[i]]);
      }
      assertLengthAndDirection(after[terminal], before[anchorIndex], before[terminal], 13.5);
      assert.deepEqual(worldVertices(original), before);
    }
  }
});

test('preserves negative-slope directions, short segments and two-point paths', () => {
  const cases = [
    { points: [{ x: 10, y: 0 }, { x: 0, y: 10 }], width: 10, height: 10, end: 'start' },
    { points: [{ x: 0, y: 10 }, { x: 10, y: 0 }], width: 10, height: 10, end: 'end' },
    { x: 0, y: 0, points: [{ x: 0, y: 0 }, { x: 1e-200, y: -2e-200 }], width: 1e-200, height: 2e-200, end: 'end' },
  ];
  for (const item of cases) {
    const original = path({ ...item, angle: -0.42 });
    const before = worldVertices(original);
    const terminal = item.end === 'start' ? 0 : before.length - 1;
    const anchorIndex = item.end === 'start' ? 1 : before.length - 2;
    const result = beginScenePathLengthHandle(original, item.end).preview(4.25);
    assert.equal(result.supported, true);
    const after = worldVertices(result.element);
    closePoints([after[anchorIndex]], [before[anchorIndex]]);
    assertLengthAndDirection(after[terminal], before[anchorIndex], before[terminal], 4.25);
    for (let i = 0; i < before.length; i++) if (i !== terminal) closePoints([after[i]], [before[i]]);
  }
});

test('all samples use captured geometry and the final sample matches a direct final edit', () => {
  const source = path({ angle: 0.39 });
  const snapshot = structuredClone(source);
  const handle = beginScenePathLengthHandle(source, 'end');
  const first = handle.preview(5);
  const second = handle.preview(17);
  source.points[2].x = 500;
  source.angle = 1.2;
  assert.deepEqual(handle.preview(5), first);
  const final = handle.preview(17);
  const direct = beginScenePathLengthHandle(snapshot, 'end').preview(17);
  assert.deepEqual(final, second);
  assert.deepEqual(final, direct);
  assert.deepEqual(source.points[2], { x: 500, y: 11 });
});

test('refuses invalid lengths, zero directions, bad ends, bindings and invalid geometry without partial output', () => {
  for (const length of [0, -1, NaN, Infinity, -Infinity, '3', null]) {
    assert.deepEqual(beginScenePathLengthHandle(path(), 'end').preview(length),
      { supported: false, reason: 'invalid-length' });
  }
  assert.deepEqual(beginScenePathLengthHandle(path({ points: [{ x: 1, y: 1 }, { x: 1, y: 1 }], width: 0, height: 0 }), 'end'),
    { supported: false, reason: 'zero-length-direction' });
  assert.deepEqual(beginScenePathLengthHandle(path({ startBinding: { elementId: 'other' } }), 'end'),
    { supported: false, reason: 'bindings-unsupported' });
  assert.deepEqual(beginScenePathLengthHandle(path(), 'middle'),
    { supported: false, reason: 'invalid-end' });
  assert.deepEqual(beginScenePathLengthHandle(path({ type: 'rectangle' }), 'end'),
    { supported: false, reason: 'path-type-unsupported' });
  const overflowing = path({ x: Number.MAX_VALUE / 4, width: 0, height: 0,
    points: [{ x: 0, y: 0 }, { x: Number.MAX_VALUE / 4, y: 0 }] });
  assert.deepEqual(beginScenePathLengthHandle(overflowing, 'end').preview(Number.MAX_VALUE),
    { supported: false, reason: 'invalid-geometry' });
});

test('delegates endpoint rebasing to previewPathVertexEdit and keeps source untouched', () => {
  const source = path({ angle: 0.28 });
  const before = worldVertices(source);
  const result = beginScenePathLengthHandle(source, 'start').preview(9);
  assert.equal(result.supported, true);
  const moved = worldVertices(result.element);
  const endpoint = {
    x: before[1].x + (before[0].x - before[1].x) / Math.hypot(before[0].x - before[1].x, before[0].y - before[1].y) * 9,
    y: before[1].y + (before[0].y - before[1].y) / Math.hypot(before[0].x - before[1].x, before[0].y - before[1].y) * 9,
  };
  const direct = previewPathVertexEdit(source, { kind: 'move', index: 0, point: endpoint });
  assert.equal(direct.supported, true);
  assert.deepEqual(result, direct);
  assert.deepEqual(worldVertices(source), before);
});
