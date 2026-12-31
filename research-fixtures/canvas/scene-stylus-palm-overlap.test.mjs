import assert from 'node:assert/strict';
import test from 'node:test';
import {evaluateStylusTrace} from './scene-stylus-palm-overlap.mjs';

const empty = (overrides = {}) => ({pointerObservations: [], viewportChanges: [], strokeSamples: [], intervals: [],
  coverage: {pointer: true, viewport: true, samples: true}, ...overrides});
const down = (at, id, kind, strokeId) => ({at, id, kind, phase: 'down', ...(strokeId ? {strokeId} : {})});
const end = (at, id, kind, phase = 'up') => ({at, id, kind, phase});

test('reports a touch already present when the pen stroke begins without naming a palm', () => {
  const result = evaluateStylusTrace(empty({pointerObservations: [
    down(1, 4, 'touch'), down(2, 8, 'pen', 'stroke-a'), end(5, 8, 'pen'), end(6, 4, 'touch'),
  ], strokeSamples: [{at: 2, strokeId: 'stroke-a', sequence: 0}, {at: 5, strokeId: 'stroke-a', sequence: 1}]}));
  assert.equal(result.status, 'findings');
  assert.deepEqual(result.diagnostics.map(({type, strokeId, pointerId}) => [type, strokeId, pointerId]),
    [['secondary-contact-overlap', 'stroke-a', 4]]);
});

test('reports overlapping fingers as separate contact epochs', () => {
  const result = evaluateStylusTrace(empty({pointerObservations: [
    down(1, 1, 'pen', 'stroke-a'), down(2, 2, 'touch'), down(3, 3, 'touch'),
    end(4, 2, 'touch'), end(5, 3, 'touch'), end(6, 1, 'pen'),
  ]}));
  assert.deepEqual(result.diagnostics.filter(d => d.type === 'secondary-contact-overlap').map(d => d.pointerId), [2, 3]);
});

test('checks overlap against each resumed pen contact epoch', () => {
  const gap = evaluateStylusTrace(empty({pointerObservations: [
    down(1, 1, 'pen', 'stroke-a'), end(2, 1, 'pen', 'cancel'),
    down(3, 2, 'touch'), end(4, 2, 'touch'),
    down(5, 1, 'pen', 'stroke-a'), end(6, 1, 'pen'),
  ]}));
  assert.equal(gap.status, 'clean');
  assert.equal(gap.strokeCount, 1);

  const resumed = evaluateStylusTrace(empty({pointerObservations: [
    down(1, 1, 'pen', 'stroke-a'), end(2, 1, 'pen', 'cancel'),
    down(5, 1, 'pen', 'stroke-a'), down(6, 2, 'touch'), end(7, 2, 'touch'),
  ]}));
  assert.equal(resumed.status, 'incomplete');
  assert.deepEqual(resumed.diagnostics.filter(d => d.type === 'secondary-contact-overlap').map(d =>
    [d.strokeId, d.pointerId, d.overlapStart, d.overlapEnd]), [['stroke-a', 2, 6, 7]]);
});

test('keeps observation order for contacts that meet at the same timestamp', () => {
  const result = evaluateStylusTrace(empty({pointerObservations: [
    down(1, 1, 'pen', 'stroke-a'), end(2, 1, 'pen'),
    down(2, 2, 'touch'), end(3, 2, 'touch'),
  ]}));
  assert.equal(result.status, 'clean');
  assert.deepEqual(result.diagnostics, []);
});

test('treats pointer id reuse after cancellation as a new contact generation', () => {
  const result = evaluateStylusTrace(empty({pointerObservations: [
    down(1, 7, 'touch'), end(2, 7, 'touch', 'cancel'), down(3, 7, 'touch'), end(4, 7, 'touch'),
    down(5, 9, 'pen', 'stroke-a'), end(6, 9, 'pen'),
  ]}));
  assert.equal(result.status, 'clean');
  assert.equal(result.contactCount, 3);
});

test('reports a break when a pen leaves and returns with a skipped emitted sample', () => {
  const result = evaluateStylusTrace(empty({pointerObservations: [
    down(1, 7, 'pen', 'stroke-a'), end(2, 7, 'pen', 'cancel'),
    down(4, 7, 'pen', 'stroke-a'), end(5, 7, 'pen'),
  ], strokeSamples: [
    {at: 1, strokeId: 'stroke-a', sequence: 0}, {at: 2, strokeId: 'stroke-a', sequence: 1},
    {at: 4, strokeId: 'stroke-a', sequence: 3}, {at: 5, strokeId: 'stroke-a', sequence: 4},
  ]}));
  assert.deepEqual(result.diagnostics.filter(d => d.type === 'sample-sequence-break').map(d => [d.expected, d.observed]), [[2, 3]]);
});

test('flags viewport displacement only inside an explicitly drawing-only interval', () => {
  const result = evaluateStylusTrace(empty({intervals: [{start: 2, end: 5, drawingOnly: true}, {start: 6, end: 9, drawingOnly: false}],
    viewportChanges: [{at: 3, dx: 1, dy: 0}, {at: 7, dx: 0, dy: 10}]}));
  assert.deepEqual(result.diagnostics.map(({type, at}) => [type, at]), [['viewport-displacement-during-drawing-only', 3]]);
});

test('distinguishes an incomplete trace from an observed clean interval', () => {
  assert.equal(evaluateStylusTrace(empty()).status, 'clean');
  const result = evaluateStylusTrace(empty({coverage: {pointer: false, viewport: true, samples: false}}));
  assert.equal(result.status, 'incomplete');
  assert.deepEqual(result.incompleteSources, ['pointer', 'samples']);
});

test('bounds diagnostic output and marks overflow incomplete', () => {
  const result = evaluateStylusTrace(empty({intervals: [{start: 0, end: 4, drawingOnly: true}],
    viewportChanges: [{at: 1, dx: 1, dy: 0}, {at: 2, dx: 1, dy: 0}, {at: 3, dx: 1, dy: 0}]}), {maxDiagnostics: 2});
  assert.equal(result.status, 'incomplete');
  assert.equal(result.diagnostics.length, 2);
  assert.equal(result.diagnosticOverflow, true);
});

test('rejects malformed or unordered observations without returning a partial evaluation', () => {
  assert.throws(() => evaluateStylusTrace(empty({pointerObservations: [down(2, 1, 'pen', 'a'), end(1, 1, 'pen')]})), /ordered/);
  assert.throws(() => evaluateStylusTrace(empty({viewportChanges: [{at: 1, dx: Infinity, dy: 0}]})), /invalid/);
  assert.throws(() => evaluateStylusTrace(empty({coverage: {pointer: true, viewport: true}})), /coverage/);
  assert.throws(() => evaluateStylusTrace(empty(), {maxObservations: 0}), /bounds/);
});
