import assert from 'node:assert/strict';
import test from 'node:test';
import { observeCanvasPaintStack } from './canvas-paint-stack.mjs';

const I = [1, 0, 0, 1, 0, 0];
const viewport = [2, 0, 0, 3, 10, 20];
const state = (overrides = {}) => ({
  depth: 0,
  localTransform: I,
  viewportTransform: viewport,
  clips: [],
  ...overrides,
});
const frame = (events, entries = [], final = state(), viewportTransform = viewport) => ({
  viewportTransform,
  events,
  expected: { entries, final },
});

test('accepts nested balanced scopes and compares entries and final state with viewport intact', () => {
  const result = observeCanvasPaintStack([frame([
    { type: 'objectStart' }, { type: 'save' }, { type: 'clip' }, { type: 'save' },
    { type: 'transform', matrix: [1, 0, 0, 1, 4, 5] }, { type: 'restore' },
    { type: 'restore' }, { type: 'objectEnd' },
    { type: 'objectStart' }, { type: 'draw' }, { type: 'objectEnd' },
  ], [state(), state()])]);
  assert.equal(result.ok, true);
  assert.equal(result.frames[0].objectCount, 2);
});

test('reports restore underflow by event position and bounds diagnostics', () => {
  const result = observeCanvasPaintStack([frame([
    { type: 'restore' }, { type: 'restore' }, { type: 'restore' },
  ])], { maxDiagnostics: 2 });
  assert.equal(result.diagnosticCount, 3);
  assert.deepEqual(result.diagnostics.map(({ eventIndex, kind }) => [eventIndex, kind]), [
    [0, 'restore-underflow'], [1, 'restore-underflow'],
  ]);
  assert.equal(result.diagnosticsTruncated, true);
});

test('detects a skipped restore after a failed draw at the next object boundary', () => {
  const result = observeCanvasPaintStack([frame([
    { type: 'objectStart' }, { type: 'save' }, { type: 'transform', matrix: [1, 0, 0, 1, 7, 0] },
    { type: 'drawFailed' }, { type: 'objectEnd' },
    { type: 'objectStart' }, { type: 'objectEnd' },
  ], [state(), state()])]);
  assert.deepEqual(result.diagnostics.map(({ eventIndex, kind }) => [eventIndex, kind]), [
    [4, 'object-state-leak'], [5, 'object-entry-mismatch'], [6, 'object-state-leak'],
    [7, 'final-state-mismatch'],
  ]);
});

test('tracks clip ownership across object boundaries without returning scene identifiers', () => {
  const result = observeCanvasPaintStack([frame([
    { type: 'objectStart' }, { type: 'clip' }, { type: 'objectEnd' },
    { type: 'objectStart' }, { type: 'objectEnd' },
  ], [state(), state({ clips: [0] })], state({ clips: [0] }))]);
  assert.deepEqual(result.diagnostics.map(({ eventIndex, kind }) => [eventIndex, kind]), [
    [2, 'object-state-leak'],
  ]);
  assert.equal(JSON.stringify(result).includes('objectStart'), false);
});

test('uses canvas post-multiplication order for local affine transforms', () => {
  const scaledThenTranslated = [2, 0, 0, 2, 6, 8];
  const result = observeCanvasPaintStack([frame([
    { type: 'objectStart' },
    { type: 'transform', matrix: [2, 0, 0, 2, 0, 0] },
    { type: 'transform', matrix: [1, 0, 0, 1, 3, 4] },
    { type: 'objectEnd' },
    { type: 'objectStart' }, { type: 'objectEnd' },
  ], [state(), state({ localTransform: scaledThenTranslated })], state({ localTransform: scaledThenTranslated }))]);
  assert.deepEqual(result.diagnostics.map(({ eventIndex, kind }) => [eventIndex, kind]), [
    [3, 'object-state-leak'],
  ]);
});

test('rejects nonfinite matrices without contaminating later state', () => {
  const result = observeCanvasPaintStack([frame([
    { type: 'objectStart' }, { type: 'transform', matrix: [1, 0, 0, 1, Infinity, 0] }, { type: 'objectEnd' },
  ], [state()])]);
  assert.deepEqual(result.diagnostics.map(({ eventIndex, kind }) => [eventIndex, kind]), [
    [1, 'nonfinite-matrix'],
  ]);
});

test('keeps frame state independent', () => {
  const result = observeCanvasPaintStack([
    frame([{ type: 'objectStart' }, { type: 'transform', matrix: [1, 0, 0, 1, 2, 0] }, { type: 'objectEnd' }],
      [state()], state({ localTransform: [1, 0, 0, 1, 2, 0] })),
    frame([{ type: 'objectStart' }, { type: 'objectEnd' }],
      [state({ viewportTransform: [0, 1, -1, 0, 5, 6] })],
      state({ viewportTransform: [0, 1, -1, 0, 5, 6] }), [0, 1, -1, 0, 5, 6]),
  ]);
  assert.deepEqual(result.diagnostics.map(({ frameIndex, eventIndex, kind }) => [frameIndex, eventIndex, kind]), [
    [0, 2, 'object-state-leak'],
  ]);
  assert.equal(result.frames.length, 2);
});
