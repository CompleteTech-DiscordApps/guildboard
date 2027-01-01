import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeSceneTileDrawAmplification } from './scene-tile-draw-amplification.mjs';

const viewport = Object.freeze({ x: 0, y: 0, width: 8, height: 4 });
const options = Object.freeze({ zoom: 1, deviceScale: 1, tileSize: 4, bleed: 1 });

function shape(id, x, y, width = 1, height = 1) {
  return Object.freeze({ id, paintBounds: Object.freeze({ x, y, width, height }) });
}

test('separates normal intersections from bleed-added references and reconciles all totals', () => {
  const scene = Object.freeze([
    shape('spanning', 0, 0, 8, 4),
    shape('boundary', 4, 1, 0.5, 1),
    shape('left-margin', -0.5, 1, 0.25, 1),
    shape('right-margin', 8, 1, 0.25, 1),
    { id: 'deleted', isDeleted: true },
  ]);
  const result = analyzeSceneTileDrawAmplification(viewport, scene, options);

  assert.equal(result.suppliedBleed, 1);
  assert.equal(result.liveElementCount, 4);
  assert.equal(result.normalIntersectionReferenceCount, 3);
  assert.equal(result.marginAddedReferenceCount, 3);
  assert.equal(result.marginOnlyElementCount, 2);
  assert.equal(result.referenceCount, 6);
  assert.equal(result.uniqueReferencedElementCount, 4);
  assert.equal(result.repeatedReferenceCount, 2);
  assert.equal(result.normalRepeatedReferenceCount, 1);
  assert.equal(result.marginRepeatedReferenceCount, 1);
  assert.equal(result.tileCount, 2);
  assert.equal(result.emptyTileCount, 0);
  assert.equal(result.busiestTileCount, 3);
  assert.deepEqual(result.zeroBleed, {
    referenceCount: 3,
    tileCount: 2,
    emptyTileCount: 0,
    busiestTileCount: 2,
    uniqueReferencedElementCount: 2,
    repeatedReferenceCount: 1,
  });
  assert.deepEqual(result.tilesTouchedPerLiveElement, [
    { range: '0', elementCount: 0 },
    { range: '1', elementCount: 2 },
    { range: '2-3', elementCount: 2 },
    { range: '4-7', elementCount: 0 },
    { range: '8-15', elementCount: 0 },
    { range: '16-31', elementCount: 0 },
    { range: '32-63', elementCount: 0 },
    { range: '64+', elementCount: 0 },
  ]);
  assert.equal(result.normalIntersectionReferenceCount + result.marginAddedReferenceCount,
    result.referenceCount);
  assert.equal(result.tilesTouchedPerLiveElement.reduce((sum, bucket) => sum + bucket.elementCount, 0),
    result.liveElementCount);
});

test('counts several margin-only objects while ignoring hidden tombstones', () => {
  const result = analyzeSceneTileDrawAmplification(viewport, [
    shape('left', -0.5, 1, 0.25, 1),
    shape('right', 8, 1, 0.25, 1),
    shape('top', 2, -0.5, 0.25, 0.25),
    shape('bottom', 6, 4, 0.25, 0.25),
    { id: 'tombstone', isDeleted: true },
  ], options);
  assert.equal(result.liveElementCount, 4);
  assert.equal(result.normalIntersectionReferenceCount, 0);
  assert.equal(result.marginAddedReferenceCount, result.referenceCount);
  assert.equal(result.marginOnlyElementCount, 4);
  assert.equal(result.marginRepeatedReferenceCount, 0);
  assert.equal(result.uniqueReferencedElementCount, 4);
  assert.equal(result.referenceCount, 4);
  assert.equal(result.zeroBleed.referenceCount, 0);
  assert.equal(result.zeroBleed.uniqueReferencedElementCount, 0);
  assert.equal(result.zeroBleed.emptyTileCount, 2);
  assert.equal(result.tilesTouchedPerLiveElement.find(({ range }) => range === '1').elementCount, 4);
});

test('reports empty scenes and scenes containing only tombstones with bounded zero counts', () => {
  for (const scene of [[], [{ id: 'gone', isDeleted: true }]]) {
    const result = analyzeSceneTileDrawAmplification(viewport, scene, options);
    assert.equal(result.liveElementCount, 0);
    assert.equal(result.referenceCount, 0);
    assert.equal(result.normalIntersectionReferenceCount, 0);
    assert.equal(result.marginAddedReferenceCount, 0);
    assert.equal(result.marginOnlyElementCount, 0);
    assert.equal(result.normalRepeatedReferenceCount, 0);
    assert.equal(result.marginRepeatedReferenceCount, 0);
    assert.equal(result.emptyTileCount, 2);
    assert.equal(result.busiestTileCount, 0);
    assert.equal(result.zeroBleed.emptyTileCount, 2);
    assert.equal(result.tilesTouchedPerLiveElement.length, 8);
    assert.ok(result.tilesTouchedPerLiveElement.every(({ elementCount }) => elementCount === 0));
  }
});

test('rejects ambiguous identities and planner tile/reference limit failures', () => {
  assert.throws(() => analyzeSceneTileDrawAmplification(viewport, [
    shape('duplicate', 0, 0), shape('duplicate', 1, 0),
  ], options), /unique|id/);

  assert.throws(() => analyzeSceneTileDrawAmplification(viewport,
    [shape('spanning', 0, 0, 8, 4)], { ...options, maxTiles: 1 }), /tile count limit/);
  assert.throws(() => analyzeSceneTileDrawAmplification(viewport,
    [shape('boundary', 4, 1, 0.5, 1)], { ...options, maxReferences: 1 }), /reference limit/);
});
