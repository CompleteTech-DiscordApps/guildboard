import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IMPORT_CONTENT_LIMITS, IMPORT_CONTENT_VERSION } from '../../packages/canvas/src/import-content.ts';
import { projectImportReview } from './import-review.mjs';

const approvedUrl = 'https://docs.example/board/guide';
const policy = { approvedUrls: new Set([approvedUrl]) };
const text = (value) => ({ kind: 'text', text: value });
const link = (label, url = approvedUrl) => ({ kind: 'link', text: label, url });
const asset = (label, assetId) => ({ kind: 'asset', text: label, assetId });
const envelope = (entries, version = IMPORT_CONTENT_VERSION) => JSON.stringify({ version, entries });

test('keeps mixed entries in source order with literal labels and review counts', () => {
  const entries = [
    text('literal <label> & details'),
    link('Same label'),
    asset('Same label', 'asset_here'),
    link('Again', approvedUrl),
    asset('Other label', 'asset_here'),
  ];
  const result = projectImportReview(envelope(entries), {
    policy,
    scopedAssetIds: new Set(['asset_here']),
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.entries, [
    entries[0],
    { ...entries[1] },
    { ...entries[2], availability: 'available' },
    { ...entries[3] },
    { ...entries[4], availability: 'available' },
  ]);
  assert.deepEqual(result.summary, {
    linkCount: 2,
    assetCount: 2,
    repeatedReferences: [
      { kind: 'link', reference: approvedUrl, count: 2 },
      { kind: 'asset', reference: 'asset_here', count: 2 },
    ],
    unresolvedAssets: [],
  });
});

test('accepts empty content with an empty summary', () => {
  assert.deepEqual(projectImportReview(envelope([]), { policy, scopedAssetIds: new Set() }), {
    ok: true,
    entries: [],
    summary: { linkCount: 0, assetCount: 0, repeatedReferences: [], unresolvedAssets: [] },
  });
});

test('keeps identical labels with distinct references distinct and ordered', () => {
  const otherUrl = 'https://docs.example/board/other';
  const secondPolicy = { approvedUrls: new Set([approvedUrl, otherUrl]) };
  const entries = [link('Guide', approvedUrl), link('Guide', otherUrl), asset('Guide', 'asset_A'), asset('Guide', 'asset_B')];
  const result = projectImportReview(envelope(entries), {
    policy: secondPolicy,
    scopedAssetIds: new Set(['asset_A', 'asset_B']),
  });
  assert.deepEqual(result.entries.map(({ text: label, url, assetId }) => ({ label, url, assetId })), [
    { label: 'Guide', url: approvedUrl, assetId: undefined },
    { label: 'Guide', url: otherUrl, assetId: undefined },
    { label: 'Guide', url: undefined, assetId: 'asset_A' },
    { label: 'Guide', url: undefined, assetId: 'asset_B' },
  ]);
  assert.deepEqual(result.summary.repeatedReferences, []);
});

test('marks references absent from supplied board inventory unresolved', () => {
  const result = projectImportReview(envelope([asset('Map', 'asset_other_board')]), {
    policy,
    scopedAssetIds: new Set(['asset_this_board']),
  });
  assert.equal(result.ok, true);
  assert.equal(result.entries[0].availability, 'unresolved');
  assert.deepEqual(result.summary.unresolvedAssets, ['asset_other_board']);
});

test('rejected versions yield no preview entries', () => {
  const result = projectImportReview(envelope([text('must not preview')], IMPORT_CONTENT_VERSION + 1), {
    policy,
    scopedAssetIds: new Set(),
  });
  assert.deepEqual(result, {
    ok: false,
    code: 'UNSUPPORTED_VERSION',
    entries: [],
    summary: { linkCount: 0, assetCount: 0, repeatedReferences: [], unresolvedAssets: [] },
  });
});

test('valid but unresolved references remain distinct from malformed documents', () => {
  const missing = projectImportReview(envelope([asset('Missing', 'asset_missing')]), {
    policy,
    scopedAssetIds: new Set(),
  });
  const malformed = projectImportReview('{"version":1,"entries":[', {
    policy,
    scopedAssetIds: new Set(),
  });
  assert.equal(missing.ok, true);
  assert.equal(missing.entries[0].availability, 'unresolved');
  assert.equal(malformed.ok, false);
  assert.equal(malformed.code, 'INVALID_MESSAGE');
  assert.deepEqual(malformed.entries, []);
});

test('accepts the parser maximum entry count and preserves it in preview', () => {
  const entries = Array.from({ length: IMPORT_CONTENT_LIMITS.entries }, (_, index) => text(`entry ${index}`));
  const result = projectImportReview(envelope(entries), { policy, scopedAssetIds: new Set() });
  assert.equal(result.ok, true);
  assert.equal(result.entries.length, IMPORT_CONTENT_LIMITS.entries);
  assert.equal(result.entries.at(-1).text, `entry ${IMPORT_CONTENT_LIMITS.entries - 1}`);
});
