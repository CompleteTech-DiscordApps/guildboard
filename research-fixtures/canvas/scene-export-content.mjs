import {
  IMPORT_CONTENT_LIMITS as limits,
  IMPORT_CONTENT_VERSION,
  parseImportContent,
} from '../../packages/canvas/src/import-content.ts';

const encoder = new TextEncoder();
const prefix = `{"version":${IMPORT_CONTENT_VERSION},"entries":[`;
const suffix = ']}';
const envelopeBytes = encoder.encode(prefix + suffix).byteLength;
const invalid = Object.freeze({ ok: false, code: 'INVALID_MESSAGE' });
const tooLarge = Object.freeze({ ok: false, code: 'PAYLOAD_TOO_LARGE' });

// Read only the review's own data fields, without invoking editor accessors.
function field(record, key) {
  return Object.getOwnPropertyDescriptor(record, key)?.value;
}

/**
 * Write the ImportContent subset of projectImportReview().entries.
 * The caller supplies the current URL policy and already-scoped asset inventory.
 * No review metadata, asset bytes or partial result leaves this fixture.
 */
export function exportSceneContent(entries, options) {
  if (!Array.isArray(entries)) return invalid;
  const count = entries.length;
  if (count > limits.entries) return tooLarge;

  const { policy, scopedAssetIds } = options ?? {};
  let bytes = envelopeBytes;
  const parts = [];
  for (let index = 0; index < count; index++) {
    const entry = field(entries, index);
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return invalid;
    const kind = field(entry, 'kind');
    const text = field(entry, 'text');
    if (typeof text !== 'string') return invalid;
    if (text.length > limits.textCodeUnits) return tooLarge;

    const projected = { kind, text };
    if (kind === 'link') {
      const url = field(entry, 'url');
      if (typeof url !== 'string') return invalid;
      if (url.length > limits.urlCodeUnits) return tooLarge;
      if (typeof policy?.approvedUrls?.has !== 'function') return invalid;
      projected.url = url;
    } else if (kind === 'asset') {
      const assetId = field(entry, 'assetId');
      // Bound work before stringifying. The parser checks the full token grammar.
      if (typeof assetId !== 'string' || assetId.length > 'asset_'.length + 64) return invalid;
      projected.assetId = assetId;
    } else if (kind !== 'text') {
      return invalid;
    }

    const part = JSON.stringify(projected);
    bytes += encoder.encode(part).byteLength + (index === 0 ? 0 : 1);
    if (bytes > limits.encodedBytes) return tooLarge;
    parts.push(part);
  }

  const serialized = prefix + parts.join(',') + suffix;
  const parsed = parseImportContent(serialized, policy);
  if (!parsed.ok) return parsed;

  for (const entry of parsed.content.entries) {
    if (entry.kind !== 'asset') continue;
    if (typeof scopedAssetIds?.has !== 'function' || scopedAssetIds.has(entry.assetId) !== true) {
      return { ok: false, code: 'ASSET_UNAVAILABLE' };
    }
  }
  return { ok: true, serialized };
}
