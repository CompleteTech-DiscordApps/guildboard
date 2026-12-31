import assert from 'node:assert/strict';
import test from 'node:test';
import { RasterCache } from './raster-cache.mjs';

const request = (overrides = {}) => ({
  boardId: 'board-a',
  elementId: 'shared-element-id',
  contentVersion: 1,
  width: 10,
  height: 10,
  scale: 1,
  ...overrides,
});

function fill(cache, input) {
  const result = cache.request(input);
  assert.equal(result.status, 'miss');
  assert.equal(cache.complete(result.ticket), 'cached');
  return result.ticket;
}

test('reuses a raster across a pan and misses after one content edit', () => {
  const cache = new RasterCache({ byteBudget: 10_000 });
  fill(cache, request());
  const panned = cache.request(request());
  assert.equal(panned.status, 'hit');
  const edited = cache.request(request({ contentVersion: 2 }));
  assert.equal(edited.status, 'miss');
  assert.equal(cache.complete(edited.ticket), 'cached');
  assert.deepEqual(cache.stats(), {
    hits: 1, misses: 2, replacements: 0, evictions: 0,
    oversized: 0, lateCompletions: 0, entries: 2, bytesUsed: 800, byteBudget: 10_000,
  });
});

test('isolates equal element IDs across boards and keys dimensions and scale', () => {
  const cache = new RasterCache({ byteBudget: 20_000 });
  fill(cache, request());
  for (const other of [
    request({ boardId: 'board-b' }),
    request({ width: 11 }),
    request({ height: 11 }),
    request({ scale: 2 }),
  ]) assert.equal(cache.request(other).status, 'miss');
  assert.equal(cache.request(request()).status, 'hit');
});

test('replaces repeated completions for a key and accounts byte deltas', () => {
  const cache = new RasterCache({ byteBudget: 500 });
  const first = cache.request(request());
  const second = cache.request(request());
  assert.equal(cache.complete(first.ticket), 'cached');
  assert.equal(cache.complete(second.ticket), 'cached');
  assert.deepEqual(cache.stats(), {
    hits: 0, misses: 2, replacements: 1, evictions: 0,
    oversized: 0, lateCompletions: 0, entries: 1, bytesUsed: 400, byteBudget: 500,
  });
});

test('evicts least-recently-used entries with insertion order breaking ties', () => {
  const cache = new RasterCache({ byteBudget: 800 });
  fill(cache, request({ contentVersion: 1 }));
  fill(cache, request({ contentVersion: 2 }));
  // Both entries have the same size. Touch the first so the second is the oldest.
  assert.equal(cache.request(request({ contentVersion: 1 })).status, 'hit');
  fill(cache, request({ contentVersion: 3 }));
  assert.equal(cache.request(request({ contentVersion: 2 })).status, 'miss');
  assert.equal(cache.request(request({ contentVersion: 1 })).status, 'hit');
  assert.equal(cache.stats().evictions, 1);
});

test('rejects unsafe dimensions and multiplication overflow', () => {
  const cache = new RasterCache({ byteBudget: Number.MAX_SAFE_INTEGER });
  for (const input of [
    request({ width: 0 }),
    request({ height: -1 }),
    request({ width: 1.5 }),
    request({ width: Number.MAX_SAFE_INTEGER, height: 2 }),
    request({ width: 2 ** 26, height: 2 ** 26 }),
    request({ scale: 0 }),
    request({ scale: Infinity }),
  ]) assert.throws(() => cache.request(input), /raster request/);
  assert.deepEqual(cache.stats(), {
    hits: 0, misses: 0, replacements: 0, evictions: 0,
    oversized: 0, lateCompletions: 0, entries: 0, bytesUsed: 0, byteBudget: Number.MAX_SAFE_INTEGER,
  });
});

test('counts oversized entries without retaining them', () => {
  const cache = new RasterCache({ byteBudget: 399 });
  const result = cache.request(request());
  assert.equal(cache.complete(result.ticket), 'oversized');
  assert.deepEqual(cache.stats(), {
    hits: 0, misses: 1, replacements: 0, evictions: 0,
    oversized: 1, lateCompletions: 0, entries: 0, bytesUsed: 0, byteBudget: 399,
  });
});

test('evicts to zero remaining space before admitting an equal-budget entry', () => {
  const cache = new RasterCache({ byteBudget: 400 });
  fill(cache, request({ contentVersion: 1 }));
  fill(cache, request({ contentVersion: 2 }));
  assert.equal(cache.stats().bytesUsed, cache.stats().byteBudget);
  assert.equal(cache.stats().evictions, 1);
});

test('reset invalidates entries and ignores late completions for retired work', () => {
  const cache = new RasterCache({ byteBudget: 2_000 });
  fill(cache, request());
  const pending = cache.request(request({ contentVersion: 2 }));
  assert.equal(cache.resetContext('board-a'), true);
  assert.equal(cache.complete(pending.ticket), 'retired');
  assert.equal(cache.request(request()).status, 'miss');
  assert.equal(cache.stats().lateCompletions, 1);
  assert.equal(cache.stats().bytesUsed, 0);
});

test('cleanup removes entries and retires pending requests without image data', () => {
  const cache = new RasterCache({ byteBudget: 2_000 });
  fill(cache, request());
  const pending = cache.request(request({ contentVersion: 2 }));
  cache.clear();
  assert.deepEqual(cache.stats(), {
    hits: 0, misses: 0, replacements: 0, evictions: 0,
    oversized: 0, lateCompletions: 0, entries: 0, bytesUsed: 0, byteBudget: 2_000,
  });
  assert.equal(cache.complete(pending.ticket), 'retired');
});
