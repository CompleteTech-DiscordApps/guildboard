import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IMPORT_CONTENT_VERSION } from '../../packages/canvas/src/import-content.ts';
import { createImportRevalidation } from './import-revalidation.mjs';

const approvedUrl = 'https://docs.example/board/guide';
const otherUrl = 'https://docs.example/board/other';
const policy = (...urls) => ({ approvedUrls: new Set(urls) });
const text = (value) => ({ kind: 'text', text: value });
const link = (label, url = approvedUrl) => ({ kind: 'link', text: label, url });
const asset = (label, assetId) => ({ kind: 'asset', text: label, assetId });
const envelope = (entries) => JSON.stringify({ version: IMPORT_CONTENT_VERSION, entries });
const input = (destinationContext, overrides = {}) => ({
  policy: policy(approvedUrl),
  scopedAssetIds: new Set(['asset_shared']),
  destinationContext,
  ...overrides,
});

test('requires another review when a previously approved link is revoked', async () => {
  const flow = createImportRevalidation();
  const source = envelope([link('Guide')]);
  const review = await flow.inspect(source, async () => input({ board: 'a' }));
  const confirmation = await flow.confirm(review, async () =>
    input({ board: 'a' }, { policy: policy(otherUrl) }),
  );
  assert.equal(confirmation.ok, false);
  assert.equal(confirmation.code, 'REVIEW_REQUIRED');
});

test('requires another review when a missing referenced asset becomes available', async () => {
  const flow = createImportRevalidation();
  const source = envelope([asset('Map', 'asset_shared')]);
  const review = await flow.inspect(source, async () =>
    input({ board: 'a' }, { scopedAssetIds: new Set(['asset_other']) }),
  );
  const confirmation = await flow.confirm(review, async () => input({ board: 'a' }));
  assert.equal(confirmation.ok, false);
  assert.equal(confirmation.code, 'REVIEW_REQUIRED');
});

test('scopes colliding asset IDs by destination and ignores unrelated inventory changes', async () => {
  const flow = createImportRevalidation();
  const source = envelope([asset('Shared reference', 'asset_shared')]);
  const reviewA = await flow.inspect(source, async () => input({ guild: 'g', board: 'a' }));
  const confirmationA = await flow.confirm(reviewA, async () =>
    input({ board: 'a', guild: 'g' }, { scopedAssetIds: new Set(['asset_shared', 'asset_unrelated']) }),
  );
  assert.equal(confirmationA.ok, true);
  assert.equal(confirmationA.outcome.entries[0].availability, 'available');

  const reviewB = await flow.inspect(source, async () =>
    input({ guild: 'g', board: 'b' }, { scopedAssetIds: new Set() }),
  );
  const confirmationB = await flow.confirm(reviewB, async () =>
    input({ guild: 'g', board: 'b' }, { scopedAssetIds: new Set(['asset_unrelated']) }),
  );
  assert.equal(confirmationB.ok, true);
  assert.equal(confirmationB.outcome.entries[0].availability, 'unresolved');

  const changedDestination = await flow.confirm(reviewB, async () =>
    input({ guild: 'g', board: 'a' }, { scopedAssetIds: new Set() }),
  );
  assert.equal(changedDestination.ok, false);
  assert.equal(changedDestination.code, 'REVIEW_REQUIRED');
});

test('preserves repeated references in the inert review outcome', async () => {
  const flow = createImportRevalidation();
  const source = envelope([asset('One', 'asset_shared'), asset('Two', 'asset_shared')]);
  const review = await flow.inspect(source, async () => input({ board: 'a' }));
  assert.equal(review.ok, true);
  assert.equal(review.entries.length, 2);
  assert.deepEqual(review.summary.repeatedReferences, [
    { kind: 'asset', reference: 'asset_shared', count: 2 },
  ]);
  const confirmation = await flow.confirm(review, async () => input({ board: 'a' }));
  assert.equal(confirmation.ok, true);
  assert.equal(confirmation.outcome, review);
});

test('requires another review when source content changes', async () => {
  const flow = createImportRevalidation();
  const review = await flow.inspect(envelope([text('before')]), async () => input({ board: 'a' }));
  const confirmation = await flow.confirm(review, async () =>
    input({ board: 'a' }, { serialized: envelope([text('after')]) }),
  );
  assert.equal(confirmation.ok, false);
  assert.equal(confirmation.code, 'REVIEW_REQUIRED');
});

test('cancelled reviews cannot be confirmed', async () => {
  const flow = createImportRevalidation();
  const review = await flow.inspect(envelope([text('keep inert')]), async () => input({ board: 'a' }));
  assert.deepEqual(flow.cancel(review), { ok: false, code: 'REVIEW_CANCELLED' });
  const confirmation = await flow.confirm(review, async () => input({ board: 'a' }));
  assert.equal(confirmation.ok, false);
  assert.equal(confirmation.code, 'REVIEW_CANCELLED');
});

test('discards a stale asynchronous inspection completion', async () => {
  const flow = createImportRevalidation();
  let release;
  const delayed = flow.inspect(envelope([text('old')]), () => new Promise((resolve) => { release = resolve; }));
  const current = await flow.inspect(envelope([text('current')]), async () => input({ board: 'a' }));
  release(input({ board: 'a' }));
  const stale = await delayed;
  assert.deepEqual(stale, { ok: false, code: 'STALE_REVIEW' });
  assert.equal(current.entries[0].text, 'current');
});
