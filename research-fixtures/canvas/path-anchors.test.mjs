import assert from 'node:assert/strict';
import test from 'node:test';
import { previewPathVertexEdit } from './path-anchors.mjs';

function path(overrides = {}) {
  return {
    id: 'path-a', type: 'line', x: 10, y: 20, width: 20, height: 10, angle: 0,
    points: [{ x: 0, y: 0 }, { x: 20, y: 10 }],
    startBinding: null, endBinding: null, customData: { retained: true },
    ...overrides,
  };
}

function worldVertices(element) {
  const center = { x: element.x + element.width / 2, y: element.y + element.height / 2 };
  const c = Math.cos(element.angle);
  const s = Math.sin(element.angle);
  return element.points.map(({ x, y }) => ({
    x: center.x + c * (element.x + x - center.x) - s * (element.y + y - center.y),
    y: center.y + s * (element.x + x - center.x) + c * (element.y + y - center.y),
  }));
}

function closePoints(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((point, i) => {
    assert.ok(Math.abs(point.x - expected[i].x) < 1e-9, `x at ${i}: ${point.x} != ${expected[i].x}`);
    assert.ok(Math.abs(point.y - expected[i].y) < 1e-9, `y at ${i}: ${point.y} != ${expected[i].y}`);
  });
}

test('moving a vertex preserves every other scene point, including rotated first points and rebased bounds', () => {
  const original = path({ angle: Math.PI / 3, points: [
    { x: 0, y: 0 }, { x: 12, y: 8 }, { x: 26, y: 4 },
  ], width: 26, height: 8 });
  const before = worldVertices(original);
  const movedWorld = { x: before[0].x - 7, y: before[0].y + 11 };
  const result = previewPathVertexEdit(original, { kind: 'move', index: 0, point: movedWorld });
  assert.equal(result.supported, true);
  assert.deepEqual(worldVertices(original), before);
  const after = worldVertices(result.element);
  closePoints([after[0]], [movedWorld]);
  closePoints(after.slice(1), before.slice(1));
  assert.notEqual(result.element, original);
  assert.notEqual(result.element.points, original.points);
  assert.deepEqual(result.element.customData, original.customData);
  assert.equal(result.element.angle, original.angle);
});

test('inserting a scene point and removing a vertex preserve unaffected world points', () => {
  const original = path({ type: 'arrow', angle: -Math.PI / 4, width: 20, height: 10 });
  const before = worldVertices(original);
  const inserted = { x: 30, y: 8 };
  const add = previewPathVertexEdit(original, { kind: 'insert', index: 1, point: inserted });
  assert.equal(add.supported, true);
  closePoints(worldVertices(add.element), [before[0], inserted, before[1]]);
  const remove = previewPathVertexEdit(add.element, { kind: 'remove', index: 1 });
  assert.equal(remove.supported, true);
  closePoints(worldVertices(remove.element), before);
  assert.equal(original.points.length, 2);
});

test('repeated points and reversed paths remain valid and keep their scene coordinates', () => {
  const repeated = path({ points: [{ x: 3, y: 4 }, { x: 3, y: 4 }, { x: 9, y: 2 }], width: 6, height: 2 });
  const before = worldVertices(repeated);
  const removed = previewPathVertexEdit(repeated, { kind: 'remove', index: 1 });
  assert.equal(removed.supported, true);
  closePoints(worldVertices(removed.element), [before[0], before[2]]);

  const reversed = path({ points: [...repeated.points].reverse(), width: 6, height: 2 });
  const reverseBefore = worldVertices(reversed);
  const moved = previewPathVertexEdit(reversed, { kind: 'move', index: 2, point: { x: -4, y: 13 } });
  assert.equal(moved.supported, true);
  closePoints(worldVertices(moved.element).slice(0, 2), reverseBefore.slice(0, 2));
});

test('canceling a preview leaves the source untouched and the detached preview can be discarded', () => {
  const original = path();
  const snapshot = structuredClone(original);
  const result = previewPathVertexEdit(original, { kind: 'move', index: 1, point: { x: 50, y: 60 } });
  assert.equal(result.supported, true);
  assert.deepEqual(original, snapshot);
  const canceled = original;
  assert.deepEqual(canceled, snapshot);
});

test('invalid geometry, numeric input, indices, point count and bindings are refused clearly', () => {
  const expectReason = (element, edit, reason, options) => {
    assert.deepEqual(previewPathVertexEdit(element, edit, options), { supported: false, reason });
  };
  expectReason(path({ type: 'rectangle' }), { kind: 'move', index: 0, point: { x: 1, y: 2 } }, 'path-type-unsupported');
  expectReason(path({ startBinding: { elementId: 'other' } }), { kind: 'move', index: 0, point: { x: 1, y: 2 } }, 'bindings-unsupported');
  expectReason(path({ points: [{ x: 0, y: 0 }] }), { kind: 'move', index: 0, point: { x: 1, y: 2 } }, 'too-few-points');
  expectReason(path(), { kind: 'remove', index: 0 }, 'too-few-points');
  expectReason(path(), { kind: 'move', index: 2, point: { x: 1, y: 2 } }, 'index-out-of-range');
  expectReason(path(), { kind: 'insert', index: 3, point: { x: 1, y: 2 } }, 'index-out-of-range');
  expectReason(path(), { kind: 'remove', index: 1.5 }, 'invalid-index');
  expectReason(path(), { kind: 'move', index: 0, point: { x: NaN, y: 2 } }, 'invalid-point');
  expectReason(path({ angle: Infinity }), { kind: 'move', index: 0, point: { x: 1, y: 2 } }, 'invalid-geometry');
  expectReason(path({ points: Array.from({ length: 4 }, (_, x) => ({ x, y: x })) }),
    { kind: 'insert', index: 1, point: { x: 1, y: 2 } }, 'point-limit-exceeded', { maxPoints: 4 });
  expectReason(path(), { kind: 'scale', index: 0, point: { x: 1, y: 2 } }, 'edit-kind-unsupported');
});

test('detaches mutable metadata and refuses sparse, invalid-option, and overflowing inputs without mutation', () => {
  const original = path({
    customData: { retained: { tags: ['source'] } },
    points: [{ x: 0, y: 0 }, { x: 20, y: 10 }],
  });
  const snapshot = structuredClone(original);
  const edited = previewPathVertexEdit(original, { kind: 'move', index: 1, point: { x: 30, y: 14 } });
  assert.equal(edited.supported, true);
  assert.deepEqual(original, snapshot);
  assert.notEqual(edited.element.customData, original.customData);
  assert.notEqual(edited.element.customData.retained, original.customData.retained);
  assert.notEqual(edited.element.customData.retained.tags, original.customData.retained.tags);
  edited.element.customData.retained.tags.push('preview');
  assert.deepEqual(original.customData.retained.tags, ['source']);

  const sparse = path({ points: new Array(2) });
  const sparseSnapshot = structuredClone(sparse);
  assert.doesNotThrow(() => {
    assert.deepEqual(previewPathVertexEdit(sparse, { kind: 'move', index: 0, point: { x: 1, y: 2 } }),
      { supported: false, reason: 'invalid-geometry' });
  });
  assert.deepEqual(sparse, sparseSnapshot);

  const invalidOptions = [null, [], { maxPoints: Infinity }, { maxPoints: 1 }];
  for (const options of invalidOptions) {
    assert.doesNotThrow(() => {
      assert.equal(previewPathVertexEdit(path(), { kind: 'move', index: 0, point: { x: 1, y: 2 } }, options).supported, false);
    });
  }

  const overflowing = path({
    x: Number.MAX_VALUE,
    width: Number.MAX_VALUE,
    points: [{ x: 0, y: 0 }, { x: Number.MAX_VALUE, y: 1 }],
  });
  const overflowingSnapshot = structuredClone(overflowing);
  assert.doesNotThrow(() => {
    assert.deepEqual(previewPathVertexEdit(overflowing,
      { kind: 'move', index: 0, point: { x: -Number.MAX_VALUE, y: 0 } }),
    { supported: false, reason: 'invalid-geometry' });
  });
  assert.deepEqual(overflowing, overflowingSnapshot);
});
