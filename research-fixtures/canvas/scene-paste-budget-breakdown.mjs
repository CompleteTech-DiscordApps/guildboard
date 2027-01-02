import {
  IMPORT_CONTENT_LIMITS as limits,
  IMPORT_CONTENT_VERSION,
  parseImportContent,
} from '../../packages/canvas/src/import-content.ts';
import { exportSceneContent } from './scene-export-content.mjs';

const encoder = new TextEncoder();
const prefix = `{"version":${IMPORT_CONTENT_VERSION},"entries":[`;
const suffix = ']}';
const envelopeBytes = encoder.encode(prefix + suffix).byteLength;
const invalid = Object.freeze({ ok: false, code: 'INVALID_MESSAGE' });

function field(record, key) {
  return Object.getOwnPropertyDescriptor(record, key)?.value;
}

function byteLength(value) {
  return encoder.encode(value).byteLength;
}

function rejected(result) {
  return { ok: false, code: result.code };
}

/**
 * Measure the exact ImportContent JSON cost without returning content. This is
 * a fixture for reviewed, already-scoped entries, not an exporter or truncator.
 */
export function breakdownScenePasteBudget(entries, options) {
  if (!Array.isArray(entries)) return invalid;

  const count = entries.length;
  let firstExceeded = count > limits.entries
    ? { constraint: 'count', index: limits.entries }
    : null;
  const textLimit = { limit: limits.textCodeUnits, maximum: null, exceeded: null, firstExceededAt: null };
  const urlLimit = { limit: limits.urlCodeUnits, maximum: null, exceeded: null, firstExceededAt: null };
  const byteLimit = { limit: limits.encodedBytes, total: null, exceeded: null, firstExceededAt: null };
  const countLimit = { limit: limits.entries, actual: count, exceeded: count > limits.entries, firstExceededAt: count > limits.entries ? limits.entries : null };
  const rows = [];
  let totalBytes = envelopeBytes;
  let serialized = prefix;

  // exportSceneContent checks count before touching any entry. Preserve that
  // ordering and avoid inspecting oversized selections.
  if (count > limits.entries) {
    return {
      ok: true,
      withinLimits: false,
      entryCount: count,
      envelopeBytes,
      separatorBytes: count - 1,
      totalBytes: null,
      constraints: { count: countLimit, text: textLimit, url: urlLimit, bytes: byteLimit },
      firstExceeded,
    };
  }

  textLimit.maximum = 0;
  textLimit.exceeded = false;
  urlLimit.maximum = 0;
  urlLimit.exceeded = false;
  byteLimit.exceeded = false;

  const { policy } = options ?? {};
  for (let index = 0; index < count; index++) {
    const entry = field(entries, index);
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return invalid;
    const kind = field(entry, 'kind');
    const text = field(entry, 'text');
    if (typeof kind !== 'string' || typeof text !== 'string') return invalid;

    const textCodeUnits = text.length;
    textLimit.maximum = Math.max(textLimit.maximum, textCodeUnits);
    if (textCodeUnits > limits.textCodeUnits) {
      textLimit.exceeded = true;
      textLimit.firstExceededAt ??= index;
      firstExceeded ??= { constraint: 'text', index };
    }

    const projected = { kind, text };
    let metadataMember = null;
    if (kind === 'link') {
      const url = field(entry, 'url');
      if (typeof url !== 'string' || typeof policy?.approvedUrls?.has !== 'function') return invalid;
      urlLimit.maximum = Math.max(urlLimit.maximum, url.length);
      if (url.length > limits.urlCodeUnits) {
        urlLimit.exceeded = true;
        urlLimit.firstExceededAt ??= index;
        firstExceeded ??= { constraint: 'url', index };
      }
      projected.url = url;
      metadataMember = `"url":${JSON.stringify(url)}`;
    } else if (kind === 'asset') {
      const assetId = field(entry, 'assetId');
      if (typeof assetId !== 'string' || assetId.length > 'asset_'.length + 64) return invalid;
      projected.assetId = assetId;
      metadataMember = `"assetId":${JSON.stringify(assetId)}`;
    } else if (kind !== 'text') {
      return invalid;
    }

    const kindMember = `"kind":${JSON.stringify(kind)}`;
    const textMember = `"text":${JSON.stringify(text)}`;
    const members = [kindMember, textMember, ...(metadataMember ? [metadataMember] : [])];
    const bodyBytes = members.reduce((sum, member) => sum + byteLength(member), 0) + members.length - 1;
    const jsonBytes = bodyBytes + 2; // object braces
    const separatorBytes = index === 0 ? 0 : 1;
    totalBytes += jsonBytes + separatorBytes;
    serialized += (index === 0 ? '' : ',') + JSON.stringify(projected);
    rows.push({
      index,
      kind,
      textCodeUnits,
      textJsonBytes: byteLength(JSON.stringify(text)),
      kindMemberBytes: byteLength(kindMember),
      metadataBytes: metadataMember ? byteLength(metadataMember) : 0,
      objectBytes: jsonBytes,
      separatorBytes,
      cumulativeBytes: totalBytes,
    });

    if (totalBytes > limits.encodedBytes) {
      byteLimit.exceeded = true;
      byteLimit.firstExceededAt ??= index;
      firstExceeded ??= { constraint: 'bytes', index };
    }
  }
  serialized += suffix;
  byteLimit.total = totalBytes;

  // Reuse the canonical parser as a semantic cross-check. Its failure response
  // carries only a code, so invalid input is never echoed in diagnostics.
  if (firstExceeded === null) {
    const exported = exportSceneContent(entries, options);
    if (!exported.ok) return rejected(exported);
    if (byteLength(exported.serialized) !== totalBytes || exported.serialized !== serialized) {
      return invalid;
    }
    const parsed = parseImportContent(exported.serialized, policy);
    if (!parsed.ok) return rejected(parsed);
  }

  return {
    ok: true,
    withinLimits: firstExceeded === null,
    entryCount: count,
    envelopeBytes,
    separatorBytes: Math.max(0, count - 1),
    totalBytes,
    constraints: { count: countLimit, text: textLimit, url: urlLimit, bytes: byteLimit },
    firstExceeded,
    entries: rows,
  };
}
