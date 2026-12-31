import { projectImportReview } from './import-review.mjs';

const emptySummary = () => ({
  linkCount: 0,
  assetCount: 0,
  repeatedReferences: [],
  unresolvedAssets: [],
});

function summarize(entries) {
  const references = new Map();
  const unresolvedAssets = [];
  const seenUnresolved = new Set();

  for (const entry of entries) {
    if (entry.kind === 'link') {
      const key = `link\0${entry.url}`;
      references.set(key, {
        kind: 'link',
        reference: entry.url,
        count: (references.get(key)?.count ?? 0) + 1,
      });
    } else if (entry.kind === 'asset') {
      const key = `asset\0${entry.assetId}`;
      references.set(key, {
        kind: 'asset',
        reference: entry.assetId,
        count: (references.get(key)?.count ?? 0) + 1,
      });
      if (entry.availability === 'unresolved' && !seenUnresolved.has(entry.assetId)) {
        seenUnresolved.add(entry.assetId);
        unresolvedAssets.push(entry.assetId);
      }
    }
  }

  return {
    linkCount: entries.filter((entry) => entry.kind === 'link').length,
    assetCount: entries.filter((entry) => entry.kind === 'asset').length,
    repeatedReferences: [...references.values()].filter(({ count }) => count > 1),
    unresolvedAssets,
  };
}

function validatePositions(sourcePositions, entryCount) {
  if (!Array.isArray(sourcePositions)) return null;
  const { length } = sourcePositions;
  if (length > entryCount) return null;

  const selected = new Set();
  for (let index = 0; index < length; index++) {
    if (!Object.hasOwn(sourcePositions, index)) return null;
    const position = sourcePositions[index];
    if (!Number.isSafeInteger(position) || position < 0 || position >= entryCount || selected.has(position)) {
      return null;
    }
    selected.add(position);
  }
  return selected;
}

/**
 * Project selected source positions from a fully validated bounded import.
 * This read-only fixture uses only the supplied review inventory. It neither
 * authorizes asset access nor implements import persistence or retention.
 */
export function projectImportSelectionPreview(serialized, sourcePositions, options = {}) {
  const reviewed = projectImportReview(serialized, options);
  if (!reviewed.ok) return reviewed;

  const selectedPositions = validatePositions(sourcePositions, reviewed.entries.length);
  if (!selectedPositions) {
    return {
      ok: false,
      code: 'INVALID_SELECTION',
      entries: [],
      summary: emptySummary(),
    };
  }

  const entries = reviewed.entries.flatMap((entry, sourcePosition) =>
    selectedPositions.has(sourcePosition) ? [{ sourcePosition, ...entry }] : [],
  );

  return { ok: true, entries, summary: summarize(entries) };
}
