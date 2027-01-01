import { planCanvasTilePaintList } from './canvas-tile-paint-list.mjs';

const DISTRIBUTION_RANGES = Object.freeze([
  Object.freeze({ range: '0', lower: 0, upper: 0 }),
  Object.freeze({ range: '1', lower: 1, upper: 1 }),
  Object.freeze({ range: '2-3', lower: 2, upper: 3 }),
  Object.freeze({ range: '4-7', lower: 4, upper: 7 }),
  Object.freeze({ range: '8-15', lower: 8, upper: 15 }),
  Object.freeze({ range: '16-31', lower: 16, upper: 31 }),
  Object.freeze({ range: '32-63', lower: 32, upper: 63 }),
  Object.freeze({ range: '64+', lower: 64, upper: Infinity }),
]);

function summarizePlan(plan) {
  let observedReferences = 0;
  let emptyTileCount = 0;
  let busiestTileCount = 0;
  const referencesById = new Map();

  for (const tile of plan.tiles) {
    const tileReferences = tile.elements.length;
    observedReferences += tileReferences;
    if (tileReferences === 0) emptyTileCount += 1;
    busiestTileCount = Math.max(busiestTileCount, tileReferences);
    for (const element of tile.elements) {
      referencesById.set(element.id, (referencesById.get(element.id) ?? 0) + 1);
    }
  }

  if (observedReferences !== plan.referenceCount) {
    throw new Error('tile reference count does not reconcile');
  }
  return {
    referenceCount: observedReferences,
    tileCount: plan.tiles.length,
    emptyTileCount,
    busiestTileCount,
    referencesById,
  };
}

function touchDistribution(touches) {
  const counts = DISTRIBUTION_RANGES.map(() => 0);
  for (const touched of touches) {
    const bucket = DISTRIBUTION_RANGES.findIndex(({ upper }) => touched <= upper);
    counts[bucket] += 1;
  }
  return DISTRIBUTION_RANGES.map(({ range }, index) => ({ range, elementCount: counts[index] }));
}

function publicSummary(summary) {
  const uniqueReferencedElementCount = [...summary.referencesById.values()].filter(count => count > 0).length;
  return {
    referenceCount: summary.referenceCount,
    tileCount: summary.tileCount,
    emptyTileCount: summary.emptyTileCount,
    busiestTileCount: summary.busiestTileCount,
    uniqueReferencedElementCount,
    repeatedReferenceCount: summary.referenceCount - uniqueReferencedElementCount,
  };
}

/** Compare aggregate paint-list work with supplied bleed and with bleed disabled. */
export function analyzeSceneTileDrawAmplification(viewport, scene, options = {}) {
  if (!Array.isArray(scene)) throw new TypeError('scene must be an array');
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('tile options must be an object');
  }
  if (!Number.isFinite(options.bleed) || options.bleed < 0) {
    throw new TypeError('a finite nonnegative supplied bleed is required');
  }

  const suppliedBleed = options.bleed;
  const zeroBleedPlan = planCanvasTilePaintList(viewport, scene, { ...options, bleed: 0 });
  const suppliedBleedPlan = planCanvasTilePaintList(viewport, scene, options);
  const zeroBleed = summarizePlan(zeroBleedPlan);
  const withBleed = summarizePlan(suppliedBleedPlan);

  const liveIds = new Set();
  const zeroBleedTouches = [];
  const suppliedBleedTouches = [];
  let marginOnlyElementCount = 0;
  let marginAddedReferenceCount = 0;

  for (const element of scene) {
    if (element?.isDeleted === true) continue;
    const id = element?.id;
    if (liveIds.has(id)) throw new TypeError('ambiguous live element identity');
    liveIds.add(id);

    const normalReferences = zeroBleed.referencesById.get(id) ?? 0;
    const bleedReferences = withBleed.referencesById.get(id) ?? 0;
    zeroBleedTouches.push(normalReferences);
    suppliedBleedTouches.push(bleedReferences);
    if (normalReferences === 0 && bleedReferences > 0) marginOnlyElementCount += 1;
    if (bleedReferences < normalReferences) throw new Error('bleed plan lost a normal tile reference');
    marginAddedReferenceCount += bleedReferences - normalReferences;
  }

  const uniqueReferencedElementCount = suppliedBleedTouches.filter(count => count > 0).length;
  const repeatedReferenceCount = withBleed.referenceCount - uniqueReferencedElementCount;
  const normalRepeatedReferenceCount = zeroBleed.referenceCount -
    [...zeroBleed.referencesById.values()].filter(count => count > 0).length;
  if (zeroBleed.referenceCount + marginAddedReferenceCount !== withBleed.referenceCount) {
    throw new Error('normal and margin references do not reconcile');
  }
  if (normalRepeatedReferenceCount < 0 || repeatedReferenceCount < normalRepeatedReferenceCount) {
    throw new Error('repeated reference counts do not reconcile');
  }

  return {
    suppliedBleed,
    liveElementCount: liveIds.size,
    normalIntersectionReferenceCount: zeroBleed.referenceCount,
    marginAddedReferenceCount,
    marginOnlyElementCount,
    referenceCount: withBleed.referenceCount,
    uniqueReferencedElementCount,
    repeatedReferenceCount,
    normalRepeatedReferenceCount,
    marginRepeatedReferenceCount: repeatedReferenceCount - normalRepeatedReferenceCount,
    tileCount: withBleed.tileCount,
    emptyTileCount: withBleed.emptyTileCount,
    busiestTileCount: withBleed.busiestTileCount,
    zeroBleed: publicSummary(zeroBleed),
    tilesTouchedPerLiveElement: touchDistribution(suppliedBleedTouches),
  };
}
