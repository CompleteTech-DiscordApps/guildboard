import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IMPORT_CONTENT_VERSION } from '../../packages/canvas/src/import-content.ts';
import { projectImportSelectionPreview } from './import-selection-preview.mjs';

const approvedUrl = 'https://docs.example/board/guide';
const policy = Object.freeze({ approvedUrls: new Set([approvedUrl]) });
const text = (value) => ({ kind: 'text', text: value });
const link = (label, url = approvedUrl) => ({ kind: 'link', text: label, url });
const asset = (label, assetId) => ({ kind: 'asset', text: label, assetId });
const envelope = (entries, version = IMPORT_CONTENT_VERSION) => JSON.stringify({ version, entries });

test('selects source positions in source order and distinguishes identical text', () => {
  const entries = [text('same'), link('guide'), text('same'), asset('map', 'asset_map')];
  const result = projectImportSelectionPreview(envelope(entries), [2, 0, 1], {
    policy,
    scopedAssetIds: new Set(),
  });

  assert.deepEqual(result, {
    ok: true,
    entries: [
      { sourcePosition: 0, ...entries[0] },
      { sourcePosition: 1, ...entries[1] },
      { sourcePosition: 2, ...entries[2] },
    ],
    summary: {
      linkCount: 1,
      assetCount: 0,
      repeatedReferences: [],
      unresolvedAssets: [],
    },
  });
  assert.notEqual(result.entries[0].sourcePosition, result.entries[2].sourcePosition);
});

test('accepts an empty selection with recomputed empty counts', () => {
  assert.deepEqual(projectImportSelectionPreview(envelope([link('guide'), asset('map', 'asset_map')]), [], {
    policy,
    scopedAssetIds: new Set(),
  }), {
    ok: true,
    entries: [],
    summary: { linkCount: 0, assetCount: 0, repeatedReferences: [], unresolvedAssets: [] },
  });
});

test('recomputes repeated references for the chosen subset', () => {
  const entries = [asset('first', 'asset_map'), asset('second', 'asset_map'), link('one'), link('two')];
  const result = projectImportSelectionPreview(envelope(entries), [1, 0, 2], {
    policy,
    scopedAssetIds: new Set(['asset_map']),
  });

  assert.deepEqual(result.entries.map(({ sourcePosition }) => sourcePosition), [0, 1, 2]);
  assert.deepEqual(result.summary, {
    linkCount: 1,
    assetCount: 2,
    repeatedReferences: [{ kind: 'asset', reference: 'asset_map', count: 2 }],
    unresolvedAssets: [],
  });
  const unique = projectImportSelectionPreview(envelope(entries), [1], {
    policy,
    scopedAssetIds: new Set(['asset_map']),
  });
  assert.deepEqual(unique.summary.repeatedReferences, []);
});

test('removes unresolved requirements when their asset entry is not selected', () => {
  const entries = [asset('missing', 'asset_missing'), text('keep')];
  const result = projectImportSelectionPreview(envelope(entries), [1], {
    policy,
    scopedAssetIds: new Set(),
  });
  assert.deepEqual(result.entries, [{ sourcePosition: 1, ...entries[1] }]);
  assert.deepEqual(result.summary.unresolvedAssets, []);
});

test('preserves approved links and rejects duplicate or invalid positions', () => {
  const source = envelope([link('guide'), text('other')]);
  const accepted = projectImportSelectionPreview(source, [0], { policy, scopedAssetIds: new Set() });
  assert.deepEqual(accepted.entries, [{ sourcePosition: 0, kind: 'link', text: 'guide', url: approvedUrl }]);

  for (const positions of [[0, 0], [-1], [2], [0.5], [Number.MAX_SAFE_INTEGER], null]) {
    assert.deepEqual(projectImportSelectionPreview(source, positions, { policy, scopedAssetIds: new Set() }), {
      ok: false,
      code: 'INVALID_SELECTION',
      entries: [],
      summary: { linkCount: 0, assetCount: 0, repeatedReferences: [], unresolvedAssets: [] },
    });
  }
});

test('rejects a missing position instead of returning a partial preview', () => {
  const positions = [0, 1];
  delete positions[1];
  assert.deepEqual(projectImportSelectionPreview(envelope([text('first'), text('second')]), positions), {
    ok: false,
    code: 'INVALID_SELECTION',
    entries: [],
    summary: { linkCount: 0, assetCount: 0, repeatedReferences: [], unresolvedAssets: [] },
  });
});

test('rejects selections longer than the document before reading positions', () => {
  const positions = [0, 0];
  Object.defineProperty(positions, 0, { get: () => assert.fail('read an oversized selection') });
  assert.equal(projectImportSelectionPreview(envelope([text('only')]), positions).code, 'INVALID_SELECTION');
});

test('uses the same positions for validation and preview', () => {
  const positions = [0];
  let reads = 0;
  Object.defineProperty(positions, 0, { get: () => reads++ });
  const result = projectImportSelectionPreview(envelope([text('first'), text('second')]), positions);
  assert.deepEqual(result.entries, [{ sourcePosition: 0, ...text('first') }]);
  assert.equal(reads, 1);
});

test('does not allow selection to rescue an invalid complete document', () => {
  const invalid = envelope([text('valid entry'), link('unapproved', 'https://elsewhere.example/private')]);
  const result = projectImportSelectionPreview(invalid, [0], { policy, scopedAssetIds: new Set() });
  assert.deepEqual(result, {
    ok: false,
    code: 'INVALID_MESSAGE',
    entries: [],
    summary: { linkCount: 0, assetCount: 0, repeatedReferences: [], unresolvedAssets: [] },
  });
});

test('does not mutate frozen selection inputs or review options', () => {
  const entries = Object.freeze([
    Object.freeze(text('same')),
    Object.freeze(text('same')),
    Object.freeze(asset('known', 'asset_known')),
  ]);
  const serialized = envelope(entries);
  const positions = Object.freeze([2, 0]);
  const inventory = new Set(['asset_known']);
  const options = Object.freeze({ policy, scopedAssetIds: inventory });
  const before = { serialized, positions: [...positions], inventory: [...inventory] };

  const result = projectImportSelectionPreview(serialized, positions, options);

  assert.deepEqual(result.entries, [
    { sourcePosition: 0, kind: 'text', text: 'same' },
    { sourcePosition: 2, kind: 'asset', text: 'known', assetId: 'asset_known', availability: 'available' },
  ]);
  assert.deepEqual({ serialized, positions: [...positions], inventory: [...inventory] }, before);
});
