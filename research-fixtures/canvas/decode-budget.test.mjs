import assert from 'node:assert/strict';
import test from 'node:test';
import { createImageDecodeDouble } from '../../tests/support/image-decode.mjs';
import { createDecodeBudget } from './decode-budget.mjs';

const scope = { guildId: 'guild', boardId: 'board', lineageId: 'line', accessPeriod: 'read' };
const size = (width, height = 1) => ({ width, height });

function fixture(t, scripts, maxConcurrent, maxPixels) {
  const decoder = createImageDecodeDouble(scripts);
  const starts = [];
  const bitmaps = [];
  const budget = createDecodeBudget({
    maxConcurrent,
    maxPixels,
    decode(reference) {
      starts.push({ reference, ...budget.stats() });
      return decoder.decode(reference).then(bitmap => {
        bitmaps.push(bitmap);
        return bitmap;
      });
    },
  });
  const view = budget.setScope(scope);
  const pending = decoder.pendingRequestIds;
  async function complete(id = pending()[0]) {
    assert.equal(decoder.complete(id), true);
    await new Promise(resolve => setImmediate(resolve));
  }
  t.after(() => {
    budget.dispose();
    assert.deepEqual(pending(), []);
    assert.equal(decoder.openBitmapCount(), 0);
    assert.equal(decoder.closedBitmapCount(), decoder.allocatedBitmapCount());
    for (const bitmap of bitmaps) assert.equal(bitmap.closeCount, 1);
    assert.equal(budget.stats().reservedPixels, 0);
    assert.equal(budget.stats().active, 0);
    assert.equal(budget.stats().queued, 0);
  });
  return { budget, view, pending, complete, starts, bitmaps };
}

test('reserves before decoding, fills gaps and charges visible bitmaps until release', async t => {
  const { budget, view, complete, starts } = fixture(t, {
    a: size(3, 2), b: size(5), c: size(2, 2), d: size(1),
  }, 2, 10);
  const a = view.acquire('a', size(3, 2));
  const b = view.acquire('b', size(5));
  const c = view.acquire('c', size(2, 2));
  const d = view.acquire('d', size(1));
  assert.deepEqual(starts.map(s => [s.reference, s.active, s.reservedPixels]),
    [['a', 1, 6], ['c', 2, 10]]);
  assert.equal(budget.stats().queued, 2);
  assert.equal(a.bitmap, undefined);
  await complete();
  assert.equal(a.status, 'ready');
  assert.equal(budget.stats().active, 1);
  assert.equal(budget.stats().reservedPixels, 10);
  assert.equal(d.status, 'queued');
  a.release();
  assert.equal(b.status, 'decoding');
  assert.equal(d.status, 'queued');
  await complete();
  assert.equal(c.status, 'ready');
  assert.equal(d.status, 'decoding');
  await complete();
  await complete();
  assert.equal(budget.stats().peakActive, 2);
  assert.equal(budget.stats().peakReservedPixels, 10);
  assert.equal(budget.stats().rejected, 0);
});

test('failure refunds both budgets, advances the queue and allows a retry', async t => {
  const { budget, view, complete, starts } = fixture(t, {
    bad: { ...size(8), failure: 'scripted' }, good: size(8),
  }, 1, 8);
  const bad = view.acquire('bad', size(8));
  const other = view.acquire('bad', size(8));
  const good = view.acquire('good', size(8));
  await complete();
  assert.equal(bad.status, 'failed');
  assert.equal(other.status, 'failed');
  assert.equal(bad.bitmap, undefined);
  assert.equal(budget.stats().failed, 1);
  assert.equal(good.status, 'decoding');
  const retry = view.acquire('bad', size(8));
  bad.release();
  await complete();
  good.release();
  assert.equal(retry.status, 'decoding');
  await complete();
  assert.deepEqual(starts.map(s => s.reference), ['bad', 'good', 'bad']);
});

test('queued, decoding and ready consumers share one lifetime until the last release', async t => {
  const { budget, view, starts, complete } = fixture(t, { a: size(1), b: size(3) }, 1, 4);
  view.acquire('a', size(1));
  const first = view.acquire('b', size(3));
  const second = budget.setScope({ ...scope }).acquire('b', size(3));
  assert.equal(budget.stats().queued, 1);
  first.release();
  await complete();
  const third = view.acquire('b', size(3));
  second.release();
  second.release();
  await complete();
  const fourth = view.acquire('b', size(3));
  const bitmap = third.bitmap;
  assert.equal(second.bitmap, undefined);
  assert.equal(fourth.bitmap, bitmap);
  third.release();
  assert.equal(bitmap.closed, false);
  fourth.release();
  assert.equal(bitmap.closeCount, 1);
  const next = view.acquire('b', size(3));
  await complete();
  assert.notEqual(next.bitmap, bitmap);
  assert.equal(starts.length, 3);
});

test('smaller actual dimensions unblock work and affordable growth raises the peak', async t => {
  const { budget, view, complete } = fixture(t, { a: size(2, 2), b: size(3, 2) }, 2, 10);
  const a = view.acquire('a', size(4, 2));
  const b = view.acquire('b', size(3));
  assert.equal(b.status, 'queued');
  await complete();
  assert.equal(a.bitmap.width, 2);
  assert.equal(b.status, 'decoding');
  assert.equal(budget.stats().reservedPixels, 7);
  await complete();
  assert.equal(b.bitmap.height, 2);
  assert.equal(budget.stats().reservedPixels, 10);
  assert.equal(budget.stats().peakReservedPixels, 10);
});

test('excess growth cannot consume a sibling reservation or publish a bitmap', async t => {
  const { budget, view, pending, complete, bitmaps } = fixture(t, {
    a: size(6), b: size(5), c: size(11),
  }, 2, 10);
  const a = view.acquire('a', size(6));
  const b = view.acquire('b', size(4));
  const c = view.acquire('c', size(4));
  await complete(pending()[1]);
  assert.equal(b.status, 'rejected');
  assert.equal(b.bitmap, undefined);
  assert.equal(bitmaps[0].closeCount, 1);
  assert.equal(c.status, 'decoding');
  await complete();
  assert.equal(a.status, 'ready');
  await complete();
  assert.equal(c.status, 'rejected');
  assert.equal(c.bitmap, undefined);
  assert.equal(bitmaps[2].closeCount, 1);
  assert.equal(budget.stats().reservedPixels, 6);
  assert.equal(budget.stats().rejected, 2);
  assert.equal(budget.stats().peakReservedPixels, 10);
});

test('invisible queued work disappears and running work drains before readmission', async t => {
  const { budget, view, complete, starts, bitmaps } = fixture(t, { a: size(5) }, 1, 5);
  const old = view.acquire('a', size(5));
  const hidden = view.acquire('hidden', size(3));
  hidden.release();
  old.release();
  const back = view.acquire('a', size(5));
  assert.equal(budget.stats().queued, 1);
  assert.equal(budget.stats().reservedPixels, 5);
  assert.equal(starts.length, 1);
  await complete();
  assert.equal(old.bitmap, undefined);
  assert.equal(bitmaps[0].closeCount, 1);
  assert.equal(back.status, 'decoding');
  await complete();
  assert.equal(back.bitmap, bitmaps[1]);
  assert.deepEqual(starts.map(s => s.reference), ['a', 'a']);
});

test('scope changes fence old requests even after returning to the same board', async t => {
  const { budget, view, pending, complete, bitmaps } = fixture(t, { a: size(3) }, 2, 6);
  const old = view.acquire('a', size(3));
  const [oldId] = pending();
  budget.setScope({ ...scope, boardId: 'other' });
  let current = budget.setScope(scope);
  assert.throws(() => view.acquire('a', size(3)), /stale/);
  let live = current.acquire('a', size(3));
  await complete(pending()[1]);
  await complete(oldId);
  assert.equal(old.status, 'stale');
  assert.equal(old.bitmap, undefined);
  assert.equal(bitmaps[1].closeCount, 1);
  assert.equal(live.bitmap, bitmaps[0]);
  old.release();
  assert.equal(budget.stats().reservedPixels, 3);
  let next = scope;
  for (const field of Object.keys(scope)) {
    const bitmap = live.bitmap;
    const queued = current.acquire('queued', size(6));
    next = { ...next, [field]: 'changed' };
    current = budget.setScope(next);
    assert.equal(queued.status, 'stale');
    assert.equal(live.bitmap, undefined);
    assert.equal(bitmap.closeCount, 1);
    live = current.acquire('a', size(3));
    await complete();
  }
});

test('disposal releases shared bitmaps and fences queued and late completions', async t => {
  const { budget, view, complete, pending, bitmaps } = fixture(t, {
    ready: size(1), late: size(1), settling: size(1),
  }, 2, 3);
  const ready = view.acquire('ready', size(1));
  view.acquire('ready', size(1));
  await complete();
  const late = view.acquire('late', size(1));
  const settling = view.acquire('settling', size(1));
  const queued = view.acquire('queued', size(1));
  const done = complete(pending()[1]);
  budget.dispose();
  budget.dispose();
  assert.equal(bitmaps[0].closeCount, 1);
  assert.equal(ready.bitmap, undefined);
  assert.equal(queued.status, 'stale');
  assert.throws(() => budget.setScope(scope), /disposed/);
  assert.throws(() => view.acquire('ready', size(1)), /disposed/);
  await done;
  await complete();
  assert.equal(late.bitmap, undefined);
  assert.equal(settling.bitmap, undefined);
  assert.equal(bitmaps.length, 3);
  assert.ok(bitmaps.every(bitmap => bitmap.closeCount === 1));
});

test('rejects invalid inputs and unsafe pixel products without overspending', async t => {
  const decode = () => assert.fail('unexpected decode');
  for (const invalid of [undefined, 0, -1, 1.5, Infinity, 2 ** 53]) {
    assert.throws(() => createDecodeBudget({ decode, maxConcurrent: invalid, maxPixels: 4 }));
    assert.throws(() => createDecodeBudget({ decode, maxConcurrent: 1, maxPixels: invalid }));
  }
  const huge = size(Number.MAX_SAFE_INTEGER, 2);
  const { budget, view, starts, complete, bitmaps } = fixture(t, { a: huge }, 1, 4);
  assert.throws(() => budget.setScope({ ...scope, guildId: '' }));
  assert.throws(() => view.acquire('', size(4)));
  for (const estimate of [size(0), size(1, -1), size(0.5), size(5), huge]) {
    assert.equal(view.acquire('a', estimate).status, 'rejected');
  }
  assert.equal(starts.length, 0);
  const a = view.acquire('a', size(4));
  await complete();
  assert.equal(a.status, 'rejected');
  assert.equal(a.bitmap, undefined);
  assert.equal(bitmaps[0].closeCount, 1);
  assert.equal(budget.stats().rejected, 6);
});

test('a synchronous decoder error refunds the reservation before the next start', async () => {
  const decoder = createImageDecodeDouble({ ok: size(2) });
  const budget = createDecodeBudget({
    maxConcurrent: 1,
    maxPixels: 2,
    decode(reference) {
      if (reference === 'bad') throw new Error('scripted');
      return decoder.decode(reference);
    },
  });
  const view = budget.setScope(scope);
  const bad = view.acquire('bad', size(2));
  const ok = view.acquire('ok', size(2));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(bad.status, 'failed');
  assert.equal(ok.status, 'decoding');
  assert.equal(budget.stats().reservedPixels, 2);
  assert.equal(decoder.complete(decoder.pendingRequestIds()[0]), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ok.status, 'ready');
  budget.dispose();
  assert.equal(decoder.openBitmapCount(), 0);
});

test('a late failure cannot evict a replacement in another scope', async t => {
  const scripts = { a: { ...size(2), failure: 'old scope' } };
  const { budget, view, complete, pending } = fixture(t, scripts, 2, 4);
  const old = view.acquire('a', size(2));
  scripts.a = size(2);
  const next = budget.setScope({ ...scope, boardId: 'new' });
  const fresh = next.acquire('a', size(2));
  await complete(pending()[1]);
  const bitmap = fresh.bitmap;
  assert.equal(fresh.status, 'ready');
  await complete();
  assert.equal(old.status, 'stale');
  assert.equal(budget.stats().reservedPixels, 2);
  assert.equal(next.acquire('a', size(2)).bitmap, bitmap);
});
