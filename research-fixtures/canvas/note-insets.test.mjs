import assert from 'node:assert/strict';
import test from 'node:test';
import { measureNoteInsets } from './note-insets.mjs';

const note = (overrides = {}) => ({ x: 10, y: 20, width: 40, height: 30, angle: 0, ...overrides });
const insets = (overrides = {}) => ({ left: 2, right: 4, top: 3, bottom: 5, ...overrides });
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
const closePoint = (actual, expected) => {
  close(actual.x, expected.x);
  close(actual.y, expected.y);
};

test('rotated note maps inset corners and alignment anchor around the parent center', () => {
  const result = measureNoteInsets(note({ angle: Math.PI / 2 }), insets(), { width: 10, height: 8 },
    { horizontal: 'center', vertical: 'middle' });
  assert.equal(result.supported, true);
  assert.deepEqual(result.textRect, { x: 12, y: 23, width: 34, height: 22 });
  closePoint(result.sceneCorners.topLeft, { x: 42, y: 17 });
  closePoint(result.sceneCorners.topRight, { x: 42, y: 51 });
  closePoint(result.sceneCorners.bottomRight, { x: 20, y: 51 });
  closePoint(result.sceneCorners.bottomLeft, { x: 20, y: 17 });
  closePoint(result.alignment.sceneAnchor, { x: 31, y: 34 });
  assert.deepEqual(result.overflow, { horizontal: 0, vertical: 0 });
  assert.deepEqual(result.minimumBox, { width: 16, height: 16 });
});

test('unequal insets produce independent overflows and the minimum containing box', () => {
  const result = measureNoteInsets(note({ width: 20, height: 15 }),
    insets({ left: 1.5, right: 6, top: 2.25, bottom: 1 }), { width: 18, height: 9 });
  assert.deepEqual(result.textRect, { x: 11.5, y: 22.25, width: 12.5, height: 11.75 });
  assert.deepEqual(result.overflow, { horizontal: 5.5, vertical: 0 });
  assert.deepEqual(result.minimumBox, { width: 25.5, height: 12.25 });
});

test('exact fit has zero overflow and a minimum size equal to the note box', () => {
  const result = measureNoteInsets(note({ width: 20, height: 16 }),
    insets({ left: 2, right: 3, top: 1, bottom: 4 }), { width: 15, height: 11 });
  assert.deepEqual(result.overflow, { horizontal: 0, vertical: 0 });
  assert.deepEqual(result.minimumBox, { width: 20, height: 16 });
});

test('collapsed interior remains at zero size while retaining asymmetric inset origin', () => {
  const result = measureNoteInsets(note({ width: 5, height: 6 }),
    insets({ left: 7, right: 3, top: 4, bottom: 5 }), { width: 2, height: 3 });
  assert.deepEqual(result.textRect, { x: 17, y: 24, width: 0, height: 0 });
  assert.deepEqual(result.overflow, { horizontal: 2, vertical: 3 });
  assert.deepEqual(result.minimumBox, { width: 12, height: 12 });
  Object.values(result.sceneCorners).forEach((point) => closePoint(point, { x: 17, y: 24 }));
});

test('fractional measurements stay precise and alignment changes only the anchor', () => {
  const args = [note({ width: 11.5, height: 9.5 }), insets({ left: 0.25, right: 1.25, top: 0.5, bottom: 0.75 }),
    { width: 8.125, height: 6.25 }];
  const leftTop = measureNoteInsets(...args, { horizontal: 'left', vertical: 'top' });
  const rightBottom = measureNoteInsets(...args, { horizontal: 'right', vertical: 'bottom' });
  assert.deepEqual(leftTop.textRect, { x: 10.25, y: 20.5, width: 10, height: 8.25 });
  closePoint(leftTop.alignment.anchor, { x: 10.25, y: 20.5 });
  closePoint(rightBottom.alignment.anchor, { x: 20.25, y: 28.75 });
  assert.deepEqual(leftTop.textRect, rightBottom.textRect);
  assert.deepEqual(leftTop.sceneCorners, rightBottom.sceneCorners);
});

test('returned geometry is detached from inputs and other returned points', () => {
  const source = note();
  const pad = insets();
  const result = measureNoteInsets(source, pad, { width: 5, height: 6 });
  result.textRect.x = -1;
  result.sceneCorners.topLeft.x = -2;
  result.alignment.anchor.y = -3;
  assert.deepEqual(source, note());
  assert.deepEqual(pad, insets());
  assert.notEqual(result.sceneCorners.topLeft, result.sceneCorners.topRight);
});

test('invalid geometry, insets, measurements and alignments are refused', () => {
  assert.deepEqual(measureNoteInsets(null, insets(), { width: 1, height: 1 }),
    { supported: false, reason: 'invalid-note-geometry' });
  assert.deepEqual(measureNoteInsets(note(), insets({ right: -1 }), { width: 1, height: 1 }),
    { supported: false, reason: 'invalid-insets' });
  assert.deepEqual(measureNoteInsets(note(), insets(), { width: Infinity, height: 1 }),
    { supported: false, reason: 'invalid-text-measurement' });
  assert.deepEqual(measureNoteInsets(note(), insets(), { width: 1, height: 1 }, { horizontal: 'justify' }),
    { supported: false, reason: 'invalid-alignment' });
});
