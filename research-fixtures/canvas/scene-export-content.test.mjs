import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  IMPORT_CONTENT_LIMITS as limits,
  IMPORT_CONTENT_VERSION as version,
  parseImportContent,
} from '../../packages/canvas/src/import-content.ts';
import { projectImportReview } from './import-review.mjs';
import { exportSceneContent } from './scene-export-content.mjs';

const url = 'https://docs.example/board/guide';
const policy = { approvedUrls: new Set([url]) };
const options = { policy, scopedAssetIds: new Set(['asset_map']) };
const text = (value) => ({ kind: 'text', text: value });
const link = { kind: 'link', text: 'Guide', url };
const asset = { kind: 'asset', text: 'Map', assetId: 'asset_map' };
const invalid = { ok: false, code: 'INVALID_MESSAGE' };
const tooLarge = { ok: false, code: 'PAYLOAD_TOO_LARGE' };
const unavailable = { ok: false, code: 'ASSET_UNAVAILABLE' };

function roundTrip(input, expected = input, scope = options) {
  const result = exportSceneContent(input, scope);
  assert.equal(result.ok, true);
  assert.deepEqual(parseImportContent(result.serialized, scope.policy), {
    ok: true,
    content: { version, entries: expected },
  });
  return result.serialized;
}

test('round trips review entries in order with repeated references and literal text', () => {
  const entries = [
    text('Café "A" \\ 😀\ne\u0301'),
    link,
    asset,
    { ...link, text: 'Again' },
    { ...asset, text: 'Same map' },
  ];
  const review = projectImportReview(JSON.stringify({ version, entries }), options);
  assert.equal(review.ok, true);
  const input = review.entries.map((entry) => Object.freeze({
    ...entry,
    editorState: { selected: true },
    get session() { assert.fail('session metadata was read'); },
    toJSON() { assert.fail('review entry was serialized directly'); },
  }));
  roundTrip(Object.freeze(input), entries);
});

test('uses only the reference appropriate to each kind', () => {
  roundTrip([
    { ...text('plain'), url, assetId: 'asset_other' },
    { ...link, assetId: 'asset_other' },
    { ...asset, url: 'https://other.example/' },
  ], [text('plain'), link, asset]);
});

test('requires current, exact URL approval and canonical HTTPS', () => {
  assert.deepEqual(exportSceneContent([link]), invalid);
  assert.deepEqual(exportSceneContent([link], { policy: {} }), invalid);
  assert.deepEqual(exportSceneContent([text('first'), { ...link, url: url + '/extra' }], options), invalid);
  for (const bad of ['http://docs.example/', 'https://docs.example/a/../b']) {
    const approvedUrls = new Set([bad]);
    assert.deepEqual(exportSceneContent([{ ...link, url: bad }], { policy: { approvedUrls } }), invalid);
  }
});

test('checks every asset against the supplied inventory regardless of review availability', () => {
  const claimed = { ...asset, availability: 'available' };
  assert.deepEqual(exportSceneContent([claimed]), unavailable);
  const missing = { ...claimed, assetId: 'asset_elsewhere' };
  assert.deepEqual(exportSceneContent([asset, text('first'), missing], options), unavailable);
  assert.deepEqual(options.scopedAssetIds, new Set(['asset_map']));
  roundTrip([{ ...asset, availability: 'unresolved' }], [asset]);
});

test('rejects malformed or unsupported content without returning a partial export', () => {
  for (const input of [null, {}, 'text', Array(1)]) {
    assert.deepEqual(exportSceneContent(input, options), invalid);
  }
  for (const bad of [
    null, [], { kind: 'image', text: 'unsupported' }, text('\ud800'), text(1n),
    text({ toJSON: () => 'coerced' }), { ...link, url: null },
    { ...asset, assetId: '../map' }, Object.create(text('inherited')),
    { kind: 'text', get text() { assert.fail('called a text accessor'); } },
  ]) {
    assert.deepEqual(exportSceneContent([text('first'), bad], options), invalid);
  }
  roundTrip([]);
});

test('enforces entry and field limits before serializing', () => {
  const maximum = Array.from({ length: limits.entries }, () => text(''));
  roundTrip(maximum);
  const extra = [...maximum, text('')];
  Object.defineProperty(extra, 0, { get() { assert.fail('read oversized input'); } });
  assert.deepEqual(exportSceneContent(extra, options), tooLarge);
  const label = '😀'.repeat(limits.textCodeUnits / 2);
  roundTrip([text(label)]);
  assert.deepEqual(exportSceneContent([text(label + 'a')], options), tooLarge);
});

test('accepts maximum references and rejects longer ones even when listed', () => {
  const longestUrl = url.padEnd(limits.urlCodeUnits, 'a');
  const longestId = 'asset_' + 'A'.repeat(64);
  const scope = {
    policy: { approvedUrls: new Set([longestUrl, longestUrl + 'a']) },
    scopedAssetIds: new Set([longestId, longestId + 'A']),
  };
  const entries = [{ ...link, url: longestUrl }, { ...asset, assetId: longestId }];
  roundTrip(entries, entries, scope);
  assert.deepEqual(exportSceneContent([{ ...link, url: longestUrl + 'a' }], scope), tooLarge);
  assert.deepEqual(exportSceneContent([{ ...asset, assetId: longestId + 'A' }], scope), invalid);
});

test('counts UTF-8 bytes of the entire JSON envelope including quotes and escapes', () => {
  const entries = Array.from({ length: 8 }, () => text('😀"\\'.repeat(1000)));
  const bytes = () => Buffer.byteLength(JSON.stringify({ version, entries }), 'utf8');
  entries.push(text(''));
  const padding = limits.encodedBytes - bytes();
  assert.ok(padding > 0 && padding < limits.textCodeUnits);
  entries.at(-1).text = 'x'.repeat(padding);
  assert.equal(Buffer.byteLength(roundTrip(entries), 'utf8'), limits.encodedBytes);
  // Replacing one ASCII character with a quote adds one byte only after JSON escaping.
  entries.at(-1).text = '"'.padEnd(padding, 'x');
  assert.equal(bytes(), limits.encodedBytes + 1);
  assert.deepEqual(exportSceneContent(entries, options), tooLarge);
  // A later unsupported entry must never be reached once the byte budget is spent.
  assert.deepEqual(exportSceneContent([...entries, null], options), tooLarge);
});
