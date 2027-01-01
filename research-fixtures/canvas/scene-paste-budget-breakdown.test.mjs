import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  IMPORT_CONTENT_LIMITS as limits,
  IMPORT_CONTENT_VERSION as version,
  parseImportContent,
} from '../../packages/canvas/src/import-content.ts';
import { exportSceneContent } from './scene-export-content.mjs';
import { breakdownScenePasteBudget } from './scene-paste-budget-breakdown.mjs';

const url = 'https://docs.example/board/guide';
const policy = { approvedUrls: new Set([url]) };
const options = { policy, scopedAssetIds: new Set(['asset_map']) };
const text = (value) => ({ kind: 'text', text: value });
const link = { kind: 'link', text: 'Guide', url };
const asset = { kind: 'asset', text: 'Map', assetId: 'asset_map' };
const invalid = { ok: false, code: 'INVALID_MESSAGE' };

function expectedBytes(entries) {
  return Buffer.byteLength(JSON.stringify({ version, entries }), 'utf8');
}

test('matches exporter and parser byte-for-byte with escaped text, metadata and repeated assets', () => {
  const entries = [
    text('tab\t line\nquote " slash \\ 😀'),
    link,
    asset,
    { ...asset, text: 'Second reference' },
    { ...link, text: 'Second URL' },
  ];
  const result = breakdownScenePasteBudget(entries, options);
  const exported = exportSceneContent(entries, options);
  assert.equal(result.ok, true);
  assert.equal(result.withinLimits, true);
  assert.equal(result.totalBytes, expectedBytes(entries));
  assert.equal(result.totalBytes, Buffer.byteLength(exported.serialized, 'utf8'));
  assert.equal(result.entries.reduce((sum, row) => sum + row.objectBytes + row.separatorBytes, result.envelopeBytes), result.totalBytes);
  assert.deepEqual(parseImportContent(exported.serialized, policy).ok, true);
  assert.equal(Object.hasOwn(result, 'serialized'), false);
});

test('separates equal UTF-16 lengths with different UTF-8 and escaped JSON costs', () => {
  const entries = [text('ab'), text('😀')];
  const result = breakdownScenePasteBudget(entries, options);
  assert.equal(result.entries[0].textCodeUnits, result.entries[1].textCodeUnits);
  assert.equal(result.entries[0].textJsonBytes, 4);
  assert.equal(result.entries[1].textJsonBytes, 6);
  assert.equal(result.totalBytes, expectedBytes(entries));

  const escaped = breakdownScenePasteBudget([text('"')], options);
  const plain = breakdownScenePasteBudget([text('x')], options);
  assert.equal(escaped.entries[0].textJsonBytes, plain.entries[0].textJsonBytes + 1);
});

test('reports the first byte overflow for the whole selection without an export', () => {
  const entries = Array.from({ length: 8 }, () => text('😀"\\'.repeat(1000)));
  entries.push(text(''));
  const base = expectedBytes(entries);
  entries.at(-1).text = 'x'.repeat(limits.encodedBytes - base);
  assert.equal(expectedBytes(entries), limits.encodedBytes);
  assert.equal(breakdownScenePasteBudget(entries, options).withinLimits, true);

  entries.at(-1).text = '"'.padEnd(entries.at(-1).text.length, 'x');
  const result = breakdownScenePasteBudget(entries, options);
  assert.equal(result.ok, true);
  assert.equal(result.withinLimits, false);
  assert.equal(result.constraints.bytes.exceeded, true);
  assert.deepEqual(result.firstExceeded, { constraint: 'bytes', index: entries.length - 1 });
  assert.equal(result.totalBytes, limits.encodedBytes + 1);
  assert.equal(result.entries.length, entries.length);
  assert.equal(Object.hasOwn(result, 'serialized'), false);
});

test('keeps text, URL, and count failures distinct and reports first index', () => {
  const longText = text('x'.repeat(limits.textCodeUnits + 1));
  const textResult = breakdownScenePasteBudget([text('ok'), longText], options);
  assert.deepEqual(textResult.firstExceeded, { constraint: 'text', index: 1 });
  assert.equal(textResult.constraints.text.exceeded, true);
  assert.equal(textResult.constraints.url.exceeded, false);

  const longUrl = 'https://docs.example/' + 'a'.repeat(limits.urlCodeUnits);
  const urlResult = breakdownScenePasteBudget([{ kind: 'link', text: 'ok', url: longUrl }], {
    policy: { approvedUrls: new Set([longUrl]) }, scopedAssetIds: new Set(),
  });
  assert.deepEqual(urlResult.firstExceeded, { constraint: 'url', index: 0 });
  assert.equal(urlResult.constraints.url.exceeded, true);

  const oversized = Array.from({ length: limits.entries + 1 }, () => text(''));
  oversized[0] = text('x'.repeat(limits.textCodeUnits + 1));
  Object.defineProperty(oversized, 1, { get() { assert.fail('count overflow inspected an entry'); } });
  const countResult = breakdownScenePasteBudget(oversized, options);
  assert.deepEqual(countResult.firstExceeded, { constraint: 'count', index: limits.entries });
  assert.equal(countResult.constraints.count.exceeded, true);
  assert.equal(countResult.separatorBytes, oversized.length - 1);
  assert.equal(countResult.totalBytes, null);
  assert.equal(countResult.constraints.text.maximum, null);
  assert.equal(countResult.constraints.text.exceeded, null);
  assert.equal(countResult.constraints.text.firstExceededAt, null);
  assert.equal(countResult.constraints.url.maximum, null);
  assert.equal(countResult.constraints.url.exceeded, null);
  assert.equal(countResult.constraints.url.firstExceededAt, null);
  assert.equal(countResult.constraints.bytes.total, null);
  assert.equal(countResult.constraints.bytes.exceeded, null);
  assert.equal(countResult.constraints.bytes.firstExceededAt, null);
});

test('rejects invalid fields and inaccessible assets without returning source content', () => {
  const secrets = [
    { kind: 'private sentinel text', text: 'discard me' },
    { kind: 'asset', text: 'Map', assetId: 'asset_private' },
    { kind: 'text', text: '\ud800' },
  ];
  for (const entry of secrets) {
    const result = breakdownScenePasteBudget([entry], options);
    assert.equal(result.ok, false);
    assert.equal(JSON.stringify(result).includes('private sentinel text'), false);
    assert.equal(JSON.stringify(result).includes('asset_private'), false);
  }
  assert.deepEqual(breakdownScenePasteBudget([secrets[0]], options), invalid);
  assert.deepEqual(breakdownScenePasteBudget([secrets[1]], options), { ok: false, code: 'ASSET_UNAVAILABLE' });
});
