import assert from 'node:assert/strict';
import test from 'node:test';
import {selectCanvasBackingStoreResolution} from './scene-resolution-budget-fit.mjs';

const sample = (overrides = {}) => ({
  cssWidth: 100,
  cssHeight: 50,
  pixelRatios: [1],
  layerCount: 2,
  bytesPerPixel: 4,
  maxAllocationBytes: 1_000_000,
  maxBackingWidth: 10_000,
  maxBackingHeight: 10_000,
  ...overrides,
});

const candidateFor = (result, ratio) => result.candidates.find(candidate => candidate.pixelRatio === ratio);

test('chooses the highest affordable ratio independent of caller order and retains duplicate evaluations', () => {
  const result = selectCanvasBackingStoreResolution(sample({
    cssWidth: 10,
    cssHeight: 10,
    pixelRatios: [3, 1, 2, 2],
    maxAllocationBytes: 4_000,
  }));

  assert.equal(result.status, 'selected');
  assert.equal(result.selected.pixelRatio, 2);
  assert.deepEqual(result.candidates.map(candidate => candidate.pixelRatio), [3, 1, 2, 2]);
  assert.equal(candidateFor(result, 3).feasible, false);
  assert.ok(candidateFor(result, 3).exclusionReasons.includes('byte-budget'));
  assert.equal(result.candidates.filter(candidate => candidate.pixelRatio === 2).length, 2);
  assert.equal(result.candidates.filter(candidate => candidate.pixelRatio === 2).every(candidate => candidate.feasible), true);
});

test('uses upward-rounded backing dimensions and exact byte-budget equality is affordable across layers', () => {
  const result = selectCanvasBackingStoreResolution(sample({
    cssWidth: 10.2,
    cssHeight: 5.1,
    pixelRatios: [1.5, 2],
    layerCount: 3,
    maxAllocationBytes: 1_536,
  }));

  assert.equal(result.status, 'selected');
  assert.equal(result.selected.pixelRatio, 1.5);
  assert.equal(result.selected.backingWidth, 16);
  assert.equal(result.selected.backingHeight, 8);
  assert.equal(result.selected.allocationBytes, 1_536);
  assert.equal(result.selected.feasible, true);
  const higher = candidateFor(result, 2);
  assert.equal(higher.backingWidth, 21);
  assert.equal(higher.backingHeight, 11);
  assert.ok(higher.exclusionReasons.includes('byte-budget'));
});

test('zero-area views have zero estimated demand and may select the highest supplied ratio', () => {
  const result = selectCanvasBackingStoreResolution(sample({
    cssWidth: 0,
    cssHeight: 25,
    pixelRatios: [1, 3, 2],
    maxAllocationBytes: 0,
  }));

  assert.equal(result.status, 'selected');
  assert.equal(result.selected.pixelRatio, 3);
  assert.equal(result.selected.allocationBytes, 0);
  assert.equal(result.candidates.every(candidate => candidate.allocationBytes === 0), true);
});

test('reports a binding width cap for a higher candidate while the byte allowance remains sufficient', () => {
  const result = selectCanvasBackingStoreResolution(sample({
    cssWidth: 10,
    cssHeight: 10,
    pixelRatios: [3, 2, 1],
    maxBackingWidth: 20,
    maxBackingHeight: 100,
    maxAllocationBytes: 1_000_000,
  }));

  assert.equal(result.status, 'selected');
  assert.equal(result.selected.pixelRatio, 2);
  assert.ok(candidateFor(result, 3).exclusionReasons.includes('width-cap'));
  assert.equal(candidateFor(result, 3).exclusionReasons.includes('byte-budget'), false);
});

test('reports a binding height cap independently', () => {
  const result = selectCanvasBackingStoreResolution(sample({
    cssWidth: 10,
    cssHeight: 10,
    pixelRatios: [3, 2],
    maxBackingWidth: 100,
    maxBackingHeight: 20,
  }));

  assert.equal(result.selected.pixelRatio, 2);
  assert.ok(candidateFor(result, 3).exclusionReasons.includes('height-cap'));
});

test('distinguishes incomplete inputs from complete inputs with no feasible choice', () => {
  const incomplete = selectCanvasBackingStoreResolution({
    cssWidth: 10,
    cssHeight: 10,
    layerCount: 1,
    bytesPerPixel: 4,
    maxAllocationBytes: 100,
    maxBackingWidth: 10,
    maxBackingHeight: 10,
  });
  assert.equal(incomplete.status, 'incomplete-inputs');
  assert.ok(incomplete.missing.includes('pixelRatios'));

  const infeasible = selectCanvasBackingStoreResolution(sample({
    cssWidth: 10,
    cssHeight: 10,
    pixelRatios: [1, 2],
    maxAllocationBytes: 1,
    maxBackingWidth: 100,
    maxBackingHeight: 100,
  }));
  assert.equal(infeasible.status, 'no-feasible-choice');
  assert.equal(infeasible.selected, null);
  assert.equal(infeasible.candidates.every(candidate => candidate.exclusionReasons.includes('byte-budget')), true);
});

test('surfaces estimator overflow rather than returning an affordable resolution', () => {
  assert.throws(() => selectCanvasBackingStoreResolution(sample({
    cssWidth: Number.MAX_SAFE_INTEGER,
    cssHeight: 2,
    pixelRatios: [2],
    layerCount: 1,
    maxAllocationBytes: Number.MAX_SAFE_INTEGER,
    maxBackingWidth: Number.MAX_SAFE_INTEGER,
    maxBackingHeight: Number.MAX_SAFE_INTEGER,
  })), RangeError);
});
