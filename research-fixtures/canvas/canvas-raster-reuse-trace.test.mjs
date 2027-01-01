import assert from 'node:assert/strict';
import test from 'node:test';
import { replayRasterReuseTrace } from './canvas-raster-reuse-trace.mjs';

const request = (overrides = {}) => ({
  type: 'request',
  boardId: 'board-a',
  elementId: 'element-a',
  contentVersion: 1,
  width: 10,
  height: 10,
  scale: 1,
  completeAt: 0,
  ...overrides,
});

test('looping pans replay the same trace at each budget with request reconciliation and peak bytes', () => {
  const events = [request(), request({ completeAt: 1 }), request({ completeAt: 2 }), request({ completeAt: 3 })];
  const [tight, roomy] = replayRasterReuseTrace({ events, budgets: [400, 800] });

  assert.equal(tight.requestCount, 4);
  assert.deepEqual(tight.classifications, {
    firstUse: 1,
    repeatedAfterEviction: 0,
    changedInputs: 0,
    lateCompletionRework: 0,
    contextReset: 0,
    ambiguous: 0,
    hits: 3,
    misses: 1,
  });
  assert.equal(tight.cache.hits + tight.cache.misses, tight.requestCount);
  assert.equal(tight.peakRetainedBytes, 400);
  assert.equal(roomy.cache.hits, 3);
  assert.equal(roomy.peakRetainedBytes, 400);
});

test('alternating boards stay isolated and changed scale is reported as changed input', () => {
  const events = [
    request(),
    request({ boardId: 'board-b', completeAt: 1 }),
    request({ completeAt: 2 }),
    request({ scale: 2, completeAt: 3 }),
    request({ boardId: 'board-b', completeAt: 4 }),
  ];
  const [result] = replayRasterReuseTrace({ events, budgets: [1_200] });

  assert.equal(result.classifications.hits, 2);
  assert.equal(result.classifications.misses, 3);
  assert.equal(result.classifications.changedInputs, 1);
  assert.equal(result.classifications.firstUse, 2);
  assert.equal(result.cache.hits + result.cache.misses, events.length);
});

test('changed input, eviction, and context reset causes are distinct', () => {
  const events = [
    request({ completeAt: 0 }),
    request({ contentVersion: 2, completeAt: 1 }),
    request({ contentVersion: 3, completeAt: 2 }),
    request({ contentVersion: 1, completeAt: 3 }),
    { type: 'reset', boardId: 'board-a' },
    request({ contentVersion: 1, completeAt: 5 }),
  ];
  const [result] = replayRasterReuseTrace({ events, budgets: [800] });

  assert.equal(result.classifications.changedInputs, 2);
  assert.equal(result.classifications.repeatedAfterEviction, 1);
  assert.equal(result.classifications.contextReset, 1);
  assert.equal(result.classifications.hits + result.classifications.misses, 5);
  assert.equal(result.peakRetainedBytes, 800);
});

test('oversized rasters miss again without retained bytes', () => {
  const [result] = replayRasterReuseTrace({
    events: [request({ completeAt: 0 }), request({ completeAt: 1 })],
    budgets: [399],
  });

  assert.equal(result.cache.oversized, 2);
  assert.equal(result.cache.bytesUsed, 0);
  assert.equal(result.peakRetainedBytes, 0);
  assert.equal(result.classifications.firstUse, 1);
  assert.equal(result.classifications.ambiguous, 1);
});

test('reset work can complete late and a subsequent miss is attributed to lost work', () => {
  const events = [
    request({ completeAt: 4 }),
    { type: 'reset', boardId: 'board-a' },
    request({ completeAt: 2 }),
    request({ contentVersion: 2, completeAt: 3 }),
  ];
  const [result] = replayRasterReuseTrace({ events, budgets: [800] });

  assert.equal(result.classifications.lateCompletionRework, 1);
  assert.equal(result.cache.lateCompletions, 1);
  assert.deepEqual(result.completions.map(({ result: outcome }) => outcome), ['cached', 'cached', 'retired']);
  assert.equal(result.classifications.hits + result.classifications.misses, 3);
});

test('reset attributes only entries retained when the board is reset', () => {
  const events = [
    request({ elementId: 'a', completeAt: 0 }),
    request({ elementId: 'b', completeAt: 1 }),
    { type: 'reset', boardId: 'board-a' },
    request({ elementId: 'a', completeAt: 3 }),
  ];
  const [result] = replayRasterReuseTrace({ events, budgets: [400] });

  assert.equal(result.observations[2].cause, 'repeated_after_eviction');
  assert.equal(result.classifications.contextReset, 0);
  assert.equal(result.classifications.repeatedAfterEviction, 1);
});

test('successful refill clears retired-work attribution before a later eviction', () => {
  const events = [
    request({ elementId: 'a', completeAt: 3 }),
    request({ elementId: 'a', completeAt: 3 }),
    { type: 'reset', boardId: 'board-a' },
    request({ elementId: 'a', completeAt: 3 }),
    request({ elementId: 'b', completeAt: 4 }),
    request({ elementId: 'a', completeAt: 5 }),
  ];
  const [result] = replayRasterReuseTrace({ events, budgets: [400] });

  assert.equal(result.observations[4].cause, 'repeated_after_eviction');
  assert.equal(result.classifications.lateCompletionRework, 1);
  assert.equal(result.classifications.repeatedAfterEviction, 1);
});

test('out-of-order completion order is deterministic and only misses schedule completions', () => {
  const events = [
    request({ elementId: 'slow', completeAt: 3 }),
    request({ elementId: 'fast', completeAt: 2 }),
    request({ elementId: 'other', completeAt: 2 }),
    request({ elementId: 'fast', completeAt: 3 }),
    request({ elementId: 'slow', completeAt: 4 }),
  ];
  const [result] = replayRasterReuseTrace({ events, budgets: [2_000] });

  assert.equal(result.classifications.misses, 3);
  assert.equal(result.classifications.hits, 2);
  assert.deepEqual(result.completions.map(({ elementId }) => elementId), ['fast', 'other', 'slow']);
  assert.deepEqual(result.completions.map(({ completeAt }) => completeAt), [2, 2, 3]);
  assert.equal(result.cache.misses, result.classifications.misses);
});

test('rejects malformed events, completion times, and budgets', () => {
  assert.throws(() => replayRasterReuseTrace({ events: [], budgets: [] }), /budgets/);
  assert.throws(() => replayRasterReuseTrace({ events: [{ type: 'unknown' }], budgets: [10] }), /unknown/);
  assert.throws(() => replayRasterReuseTrace({ events: [request({ completeAt: 0 })], budgets: [-1] }), /budgets/);
  assert.throws(() => replayRasterReuseTrace({ events: [request({ completeAt: 2 })], budgets: [10] }), /completeAt/);
});
