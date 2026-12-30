import { parseImportContent } from '../../packages/canvas/src/import-content.ts';

/**
 * Build an inert review projection of bounded import content. Asset availability
 * is checked only against the caller's already-scoped inventory; no reference is
 * fetched or opened here.
 */
export function projectImportReview(serialized, { policy, scopedAssetIds } = {}) {
  const parsed = parseImportContent(serialized, policy);
  const emptySummary = {
    linkCount: 0,
    assetCount: 0,
    repeatedReferences: [],
    unresolvedAssets: [],
  };
  if (!parsed.ok) {
    return {
      ok: false,
      code: parsed.code,
      entries: [],
      summary: emptySummary,
    };
  }

  const inventory = scopedAssetIds ?? new Set();
  const referenceCounts = new Map();
  const entries = parsed.content.entries.map((entry) => {
    if (entry.kind === 'link') {
      const key = `link\0${entry.url}`;
      referenceCounts.set(key, {
        kind: 'link',
        reference: entry.url,
        count: (referenceCounts.get(key)?.count ?? 0) + 1,
      });
      return { ...entry };
    }
    if (entry.kind === 'asset') {
      const key = `asset\0${entry.assetId}`;
      referenceCounts.set(key, {
        kind: 'asset',
        reference: entry.assetId,
        count: (referenceCounts.get(key)?.count ?? 0) + 1,
      });
      return {
        ...entry,
        availability: inventory.has(entry.assetId) ? 'available' : 'unresolved',
      };
    }
    return { ...entry };
  });

  const unresolvedAssets = [];
  const seenUnresolved = new Set();
  for (const entry of entries) {
    if (entry.kind === 'asset' && entry.availability === 'unresolved' && !seenUnresolved.has(entry.assetId)) {
      seenUnresolved.add(entry.assetId);
      unresolvedAssets.push(entry.assetId);
    }
  }

  return {
    ok: true,
    entries,
    summary: {
      linkCount: entries.filter((entry) => entry.kind === 'link').length,
      assetCount: entries.filter((entry) => entry.kind === 'asset').length,
      repeatedReferences: [...referenceCounts.values()].filter(({ count }) => count > 1),
      unresolvedAssets,
    },
  };
}
