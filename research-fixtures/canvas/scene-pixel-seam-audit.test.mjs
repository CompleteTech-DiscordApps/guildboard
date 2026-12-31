import assert from 'node:assert/strict';
import test from 'node:test';
import { auditScenePixelSeams } from './scene-pixel-seam-audit.mjs';

const clip = (overrides = {}) => ({ x: 0, y: 0, width: 12, height: 4, ...overrides });
const tile = (id, x, width, backingX = x, backingWidth = width, overrides = {}) => ({
  id,
  logicalBounds: { x, y: 0, width, height: 4 },
  backingRect: { x: backingX, y: 0, width: backingWidth, height: 4 },
  ...overrides,
});

test('uses one projected grid for fractional scale, subpixel pan, and negative origins', () => {
  const result = auditScenePixelSeams({
    scale: 1.5,
    viewportClip: clip({ x: -1.8, width: 1.9 }),
    tiles: [
      tile('left', -2.1, 1, -3, 1, { backingRect: { x: -3, y: 0, width: 1, height: 6 } }),
      tile('right', -1.1, 1, -2, 2, { backingRect: { x: -2, y: 0, width: 2, height: 6 } }),
    ],
  });
  assert.deepEqual(result.preview.tiles.map(({ expectedBackingRect }) => expectedBackingRect), [
    { x: -3, y: 0, width: 1, height: 6 },
    { x: -2, y: 0, width: 2, height: 6 },
  ]);
  assert.deepEqual(result.summary, { gapArea: 0, duplicateArea: 0, affectedRegionCount: 0, clean: true });
});

test('reports a shared-edge gap by span and pixel area', () => {
  const result = auditScenePixelSeams({
    scale: 1,
    viewportClip: clip({ width: 8 }),
    tiles: [tile('left', 0, 4, 0, 3), tile('right', 4, 4)],
  });
  assert.deepEqual(result.summary, { gapArea: 4, duplicateArea: 0, affectedRegionCount: 1, clean: false });
  assert.deepEqual(result.regions, [{ kind: 'gap', delta: 1, x: 3, y: 0, width: 1, height: 4, area: 4 }]);
});

test('keeps a gap and duplicate distinct when their aggregate areas balance', () => {
  const result = auditScenePixelSeams({
    scale: 1,
    viewportClip: clip(),
    tiles: [
      tile('first', 0, 4, 0, 3),
      tile('middle', 4, 4, 4, 5),
      tile('last', 8, 4),
    ],
  });
  assert.equal(result.summary.gapArea, 4);
  assert.equal(result.summary.duplicateArea, 4);
  assert.equal(result.summary.clean, false);
  assert.deepEqual(result.regions, [
    { kind: 'gap', delta: 1, x: 3, y: 0, width: 1, height: 4, area: 4 },
    { kind: 'duplicate', delta: 1, x: 8, y: 0, width: 1, height: 4, area: 4 },
  ]);
});

test('clips edge tiles and actual backing rectangles to the viewport', () => {
  const result = auditScenePixelSeams({
    scale: 2,
    viewportClip: clip({ x: 2, y: 1, width: 4, height: 2 }),
    tiles: [
      tile('edge', 0, 3, 4, 2, { logicalBounds: { x: 0, y: 0, width: 3, height: 3 },
        backingRect: { x: 4, y: 2, width: 2, height: 4 } }),
      { id: 'outside', logicalBounds: { x: 20, y: 20, width: 1, height: 1 },
        backingRect: { x: 20, y: 20, width: 1, height: 1 } },
    ],
  });
  assert.deepEqual(result.preview.tiles[0].expectedBackingRect, { x: 4, y: 2, width: 2, height: 4 });
  assert.deepEqual(result.preview.tiles[1].expectedBackingRect, null);
  assert.equal(result.preview.tiles[1].visibleBackingRect, null);
  assert.equal(result.summary.gapArea, 0);
  assert.equal(result.summary.duplicateArea, 0);
  assert.deepEqual(result.regions, []);
});

test('does not mutate frozen source observations and returns detached previews', () => {
  const source = Object.freeze({
    scale: 1.5,
    viewportClip: Object.freeze({ x: -2, y: 0, width: 4, height: 2 }),
    tiles: Object.freeze([
      Object.freeze({ id: 'a', logicalBounds: Object.freeze({ x: -2, y: 0, width: 2, height: 2 }),
        backingRect: Object.freeze({ x: -3, y: 0, width: 2, height: 3 }) }),
      Object.freeze({ id: 'b', logicalBounds: Object.freeze({ x: 0, y: 0, width: 2, height: 2 }),
        backingRect: Object.freeze({ x: 0, y: 0, width: 3, height: 3 }) }),
    ]),
  });
  const before = structuredClone(source);
  const first = auditScenePixelSeams(source);
  assert.deepEqual(source, before);
  first.preview.tiles[0].actualBackingRect.x = 999;
  first.regions[0].x = 999;
  const second = auditScenePixelSeams(source);
  assert.equal(second.preview.tiles[0].actualBackingRect.x, -3);
  assert.notEqual(second.preview.tiles[0].actualBackingRect, source.tiles[0].backingRect);
  assert.notEqual(second.preview.viewportClip, source.viewportClip);
  assert.deepEqual(source, before);
});

test('rejects malformed and excessive synthetic observations before sweeping', () => {
  const valid = { scale: 1, viewportClip: clip(), tiles: [tile('a', 0, 1)] };
  assert.throws(() => auditScenePixelSeams({ ...valid, scale: 0 }), /scale/);
  assert.throws(() => auditScenePixelSeams({ ...valid, viewportClip: { x: 0, y: 0, width: 0, height: 1 } }), /viewportClip/);
  assert.throws(() => auditScenePixelSeams({ ...valid, tiles: [tile('a', 0, 1), tile('a', 1, 1)] }), /unique/);
  assert.throws(() => auditScenePixelSeams({ ...valid, tiles: [tile('a', 0, 1, 0.5, 1)] }), /safe integer/);
  assert.throws(() => auditScenePixelSeams({ ...valid, tiles: Array.from({ length: 257 }, (_, index) => tile(String(index), index, 1)) }), /between 1 and 256/);
});
