import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateCanvasBackingStoreDemand } from './scene-render-resolution.mjs';

const sample = (overrides = {}) => ({
  cssWidth: 100,
  cssHeight: 50,
  pixelRatio: 1,
  layerCount: 2,
  bytesPerPixel: 4,
  ...overrides,
});

test('rounds fractional backing dimensions upward and aggregates explicit layer bytes', () => {
  assert.deepEqual(estimateCanvasBackingStoreDemand(sample({
    cssWidth: 100.2,
    cssHeight: 50.1,
    pixelRatio: 1.5,
    layerCount: 3,
  })), {
    backingWidth: 151,
    backingHeight: 76,
    bytesPerLayer: 45904,
    allocationBytes: 137712,
    retainedPreviousBytes: 0,
    resizePeakBytes: 137712,
    allocationCeilingBytes: null,
    cleanWouldExceedCeiling: false,
    resizeWouldExceedCeiling: false,
  });
});

test('hidden zero-area canvases have zero demand', () => {
  assert.deepEqual(estimateCanvasBackingStoreDemand(sample({ cssWidth: 0 })), {
    backingWidth: 0,
    backingHeight: 50,
    bytesPerLayer: 0,
    allocationBytes: 0,
    retainedPreviousBytes: 0,
    resizePeakBytes: 0,
    allocationCeilingBytes: null,
    cleanWouldExceedCeiling: false,
    resizeWouldExceedCeiling: false,
  });
  assert.equal(estimateCanvasBackingStoreDemand(sample({ cssHeight: 0 })).allocationBytes, 0);
});

test('same-size observations repeat exactly and orientation changes use rounded new dimensions', () => {
  const portrait = sample({ cssWidth: 80, cssHeight: 120, layerCount: 1 });
  const first = estimateCanvasBackingStoreDemand(portrait);
  assert.deepEqual(estimateCanvasBackingStoreDemand(portrait), first);
  assert.deepEqual(estimateCanvasBackingStoreDemand(sample({
    cssWidth: 120,
    cssHeight: 80,
    layerCount: 1,
    previous: portrait,
  })), {
    backingWidth: 120,
    backingHeight: 80,
    bytesPerLayer: 38400,
    allocationBytes: 38400,
    retainedPreviousBytes: 38400,
    resizePeakBytes: 76800,
    allocationCeilingBytes: null,
    cleanWouldExceedCeiling: false,
    resizeWouldExceedCeiling: false,
  });
});

test('reports clean allocation and temporary old-buffer retention against the same ceiling', () => {
  const previous = sample({ cssWidth: 20, cssHeight: 10, layerCount: 1 });
  const result = estimateCanvasBackingStoreDemand(sample({
    cssWidth: 10,
    cssHeight: 10,
    layerCount: 1,
    allocationCeilingBytes: 800,
    previous,
  }));
  assert.equal(result.allocationBytes, 400);
  assert.equal(result.retainedPreviousBytes, 800);
  assert.equal(result.resizePeakBytes, 1200);
  assert.equal(result.cleanWouldExceedCeiling, false);
  assert.equal(result.resizeWouldExceedCeiling, true);
});

test('exact ceiling equality is allowed for both clean and retained allocations', () => {
  const result = estimateCanvasBackingStoreDemand(sample({
    layerCount: 1,
    allocationCeilingBytes: 40000,
    previous: sample({ layerCount: 1 }),
  }));
  assert.equal(result.allocationBytes, 20000);
  assert.equal(result.resizePeakBytes, 40000);
  assert.equal(result.cleanWouldExceedCeiling, false);
  assert.equal(result.resizeWouldExceedCeiling, false);
});

test('rejects invalid observations and unsafe intermediate or aggregate products', () => {
  for (const input of [
    sample({ cssWidth: -1 }),
    sample({ cssHeight: Infinity }),
    sample({ pixelRatio: 0 }),
    sample({ layerCount: 0 }),
    sample({ bytesPerPixel: 1.5 }),
    sample({ allocationCeilingBytes: -1 }),
  ]) {
    assert.throws(() => estimateCanvasBackingStoreDemand(input), TypeError);
  }
  assert.throws(() => estimateCanvasBackingStoreDemand(sample({
    cssWidth: Number.MAX_SAFE_INTEGER,
    pixelRatio: 2,
  })), RangeError);
  assert.throws(() => estimateCanvasBackingStoreDemand(sample({
    cssWidth: 100,
    cssHeight: 100,
    layerCount: Number.MAX_SAFE_INTEGER,
  })), RangeError);
  assert.throws(() => estimateCanvasBackingStoreDemand(sample({
    previous: sample({ cssWidth: Number.MAX_SAFE_INTEGER, pixelRatio: 2 }),
  })), RangeError);
});
