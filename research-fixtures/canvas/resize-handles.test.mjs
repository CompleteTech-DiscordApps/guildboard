import assert from 'node:assert/strict';
import test from 'node:test';
import { previewResizeHandle } from './resize-handles.mjs';

function element(overrides = {}) {
  return {
    schemaVersion: 1,
    id: '00000000-0000-4000-8000-000000000001',
    elementRevision: '1',
    type: 'rectangle',
    x: 10,
    y: 20,
    width: 40,
    height: 20,
    angle: 0,
    strokeColor: '#111111',
    backgroundColor: 'transparent',
    strokeWidth: 1,
    opacity: 100,
    index: 'a0',
    groupIds: [],
    isDeleted: false,
    link: null,
    locked: false,
    boundTextId: null,
    ...overrides,
  };
}

function worldCorner(shape, corner) {
  const right = corner.endsWith('right');
  const bottom = corner.startsWith('bottom');
  const localX = (right ? 1 : -1) * shape.width / 2;
  const localY = (bottom ? 1 : -1) * shape.height / 2;
  const centerX = shape.x + shape.width / 2;
  const centerY = shape.y + shape.height / 2;
  return {
    x: centerX + Math.cos(shape.angle) * localX - Math.sin(shape.angle) * localY,
    y: centerY + Math.sin(shape.angle) * localX + Math.cos(shape.angle) * localY,
  };
}

function movedCorner(shape, corner, localDx, localDy) {
  const moving = worldCorner(shape, corner);
  return {
    x: moving.x + Math.cos(shape.angle) * localDx - Math.sin(shape.angle) * localDy,
    y: moving.y + Math.sin(shape.angle) * localDx + Math.cos(shape.angle) * localDy,
  };
}

function close(actual, expected, epsilon = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);
}

test('all four unrotated corners resize while the opposite world corner stays fixed', () => {
  for (const corner of ['top-left', 'top-right', 'bottom-left', 'bottom-right']) {
    const original = element();
    const fixedName = corner.startsWith('top')
      ? (corner.endsWith('left') ? 'bottom-right' : 'bottom-left')
      : (corner.endsWith('left') ? 'top-right' : 'top-left');
    const pointer = movedCorner(original, corner,
      corner.endsWith('left') ? -7 : 7,
      corner.startsWith('top') ? -5 : 5);
    const preview = previewResizeHandle(original, corner, pointer);
    assert.ok(preview);
    assert.equal(preview.width, 47);
    assert.equal(preview.height, 25);
    assert.deepEqual(worldCorner(preview, fixedName), worldCorner(original, fixedName));
    assert.equal(preview.id, original.id);
    assert.equal(preview.elementRevision, original.elementRevision);
    assert.deepEqual(preview.groupIds, original.groupIds);
    assert.equal(original.width, 40);
    assert.equal(original.height, 20);
  }
});

test('rotated shape resolves pointer in its own axes and fixes the opposite corner', () => {
  const original = element({ type: 'diamond', x: 200, y: -50, width: 80, height: 30, angle: Math.PI / 3 });
  const pointer = movedCorner(original, 'bottom-right', 12, 9);
  const preview = previewResizeHandle(original, 'bottom-right', pointer);
  assert.ok(preview);
  close(preview.width, 92);
  close(preview.height, 39);
  const before = worldCorner(original, 'top-left');
  const after = worldCorner(preview, 'top-left');
  close(after.x, before.x);
  close(after.y, before.y);
});

test('ellipse and aspect-preserving previews keep the original ratio', () => {
  const original = element({ type: 'ellipse', width: 40, height: 20 });
  const pointer = movedCorner(original, 'bottom-right', 20, 5);
  const preview = previewResizeHandle(original, 'bottom-right', pointer, { preserveAspectRatio: true });
  assert.ok(preview);
  close(preview.width / preview.height, 2);
  assert.equal(preview.type, 'ellipse');
  const before = worldCorner(original, 'top-left');
  const after = worldCorner(preview, 'top-left');
  close(after.x, before.x);
  close(after.y, before.y);
});

test('stationary pointer is stable and repeated samples are recomputed from the original', () => {
  const original = element({ type: 'diamond', angle: 0.37 });
  const stationary = previewResizeHandle(original, 'bottom-right', worldCorner(original, 'bottom-right'));
  assert.ok(stationary);
  close(stationary.x, original.x);
  close(stationary.y, original.y);
  close(stationary.width, original.width);
  close(stationary.height, original.height);

  const pointerA = movedCorner(original, 'bottom-right', 10, 6);
  const pointerB = movedCorner(original, 'bottom-right', 20, 9);
  const first = previewResizeHandle(original, 'bottom-right', pointerA);
  const second = previewResizeHandle(original, 'bottom-right', pointerB);
  const direct = previewResizeHandle(original, 'bottom-right', pointerB);
  assert.deepEqual(second, direct);
  assert.notDeepEqual(first, second);
  assert.equal(original.width, 40);
});

test('large in-range coordinates work while out-of-range geometry is unavailable', () => {
  const original = element({ x: 999_900, y: -999_900, width: 50, height: 40, angle: -0 });
  const pointer = movedCorner(original, 'bottom-right', 25, 10);
  const preview = previewResizeHandle(original, 'bottom-right', pointer);
  assert.ok(preview);
  assert.equal(preview.width, 75);
  assert.equal(preview.height, 50);
  assert.equal(previewResizeHandle(original, 'bottom-right', { x: 2_000_000, y: 0 }), null);
});

test('cancellation, collapsed geometry, crossed handles, malformed values and unsupported elements return null', () => {
  const original = element();
  assert.equal(previewResizeHandle(original, 'bottom-right', null), null);
  assert.equal(previewResizeHandle(element({ width: 0 }), 'bottom-right', { x: 40, y: 40 }), null);
  assert.equal(previewResizeHandle(original, 'bottom-right', { x: 5, y: 25 }), null);
  assert.equal(previewResizeHandle(original, 'middle', { x: 50, y: 50 }), null);
  assert.equal(previewResizeHandle(original, 'bottom-right', { x: Infinity, y: 50 }), null);
  assert.equal(previewResizeHandle(element({ type: 'text' }), 'bottom-right', { x: 50, y: 50 }), null);
  assert.equal(previewResizeHandle(element({ boundTextId: '00000000-0000-4000-8000-000000000002' }),
    'bottom-right', { x: 50, y: 50 }), null);
});
