import assert from 'node:assert/strict';
import test from 'node:test';
import { planRenderTileCoverage } from './render-tile-coverage.mjs';

function options(overrides = {}) {
  return { zoom: 0.75, deviceScale: 2, tileSize: 5, bleed: 2, ...overrides };
}

test('uses one fractional-scale pixel origin for negative board coordinates', () => {
  const plan = planRenderTileCoverage(
    { x: -3.2, y: -1.1, width: 7.8, height: 4.9 },
    options({ tileSize: 4 }),
  );
  assert.equal(plan.scale, 1.5);
  assert.deepEqual(plan.pixelOrigin, { x: -5, y: -2 });
  assert.deepEqual(plan.pixelBounds, { x: -5, y: -2, width: 12, height: 8 });
  assert.deepEqual(plan.tiles[0], {
    row: 0,
    column: 0,
    destinationCrop: { x: -5, y: -2, width: 4, height: 4 },
    renderArea: { x: -7, y: -4, width: 8, height: 8 },
  });
});

test('partitions exact seams into half-open crops without gaps or double coverage', () => {
  const plan = planRenderTileCoverage(
    { x: -3, y: 2, width: 8, height: 5 },
    options(),
  );
  assert.deepEqual(plan.pixelBounds, { x: -5, y: 3, width: 13, height: 8 });
  assert.equal(plan.tiles.length, 6);
  assert.deepEqual(plan.tiles.map(({ destinationCrop: crop }) => [crop.x, crop.y, crop.width, crop.height]), [
    [-5, 3, 5, 5], [0, 3, 5, 5], [5, 3, 3, 5],
    [-5, 8, 5, 3], [0, 8, 5, 3], [5, 8, 3, 3],
  ]);
  for (const tile of plan.tiles) {
    const crop = tile.destinationCrop;
    const expanded = tile.renderArea;
    assert.ok(expanded.x <= crop.x && expanded.y <= crop.y);
    assert.ok(expanded.x + expanded.width >= crop.x + crop.width);
    assert.ok(expanded.y + expanded.height >= crop.y + crop.height);
    assert.equal(crop.x - expanded.x, 2);
    assert.equal(crop.y - expanded.y, 2);
  }
});

test('pixel occupancy oracle sees every destination pixel exactly once', () => {
  const plan = planRenderTileCoverage(
    { x: -4.25, y: 0.2, width: 13.1, height: 7.4 },
    options({ zoom: 1.125, deviceScale: 1.5, tileSize: 7, bleed: 1 }),
  );
  const occupancy = new Map();
  for (const { destinationCrop: crop } of plan.tiles) {
    for (let y = crop.y; y < crop.y + crop.height; y += 1) {
      for (let x = crop.x; x < crop.x + crop.width; x += 1) {
        const pixel = `${x},${y}`;
        occupancy.set(pixel, (occupancy.get(pixel) ?? 0) + 1);
      }
    }
  }
  assert.equal(occupancy.size, plan.pixelBounds.width * plan.pixelBounds.height);
  for (let y = plan.pixelBounds.y; y < plan.pixelBounds.y + plan.pixelBounds.height; y += 1) {
    for (let x = plan.pixelBounds.x; x < plan.pixelBounds.x + plan.pixelBounds.width; x += 1) {
      assert.equal(occupancy.get(`${x},${y}`), 1, `pixel ${x},${y}`);
    }
  }
});

test('keeps a tiny positive viewport to at least one pixel in each dimension', () => {
  const plan = planRenderTileCoverage(
    { x: -0.01, y: 0.01, width: 0.02, height: 0.02 },
    options({ zoom: 0.5, deviceScale: 1, tileSize: 2, bleed: 0 }),
  );
  assert.ok(plan.pixelBounds.width >= 1);
  assert.ok(plan.pixelBounds.height >= 1);
  assert.equal(plan.tiles.length, 1);
  assert.deepEqual(plan.tiles[0].destinationCrop, plan.pixelBounds);
});

test('rejects invalid and unsafe dimensions and scale products', () => {
  assert.throws(() => planRenderTileCoverage({ x: 0, y: 0, width: Infinity, height: 2 }, options()), /viewport/);
  assert.throws(() => planRenderTileCoverage({ x: 0, y: 0, width: 2, height: 2 }, options({ zoom: 0 })), /zoom/);
  assert.throws(() => planRenderTileCoverage({ x: 0, y: 0, width: 2, height: 2 }, options({ zoom: 1e308, deviceScale: 1e308 })), /scale/);
  assert.throws(() => planRenderTileCoverage({ x: 0, y: 0, width: Number.MAX_VALUE, height: 2 }, options()), /pixel dimensions/);
  assert.throws(() => planRenderTileCoverage({ x: 0, y: 0, width: 2, height: 2 }, options({ tileSize: 0 })), /tile size/);
  assert.throws(() => planRenderTileCoverage({ x: 0, y: 0, width: 2, height: 2 }, options({ bleed: -1 })), /bleed/);
  assert.throws(
    () => planRenderTileCoverage(
      { x: -4e15, y: -4e15, width: 8e15, height: 8e15 },
      options({ zoom: 1, deviceScale: 1, tileSize: 8e15, bleed: 1e15, maxTiles: 1 }),
    ),
    /expanded render dimensions/,
  );
});

test('rejects excessive tile counts before allocating tile descriptors', () => {
  assert.throws(
    () => planRenderTileCoverage(
      { x: 0, y: 0, width: 100, height: 100 },
      options({ zoom: 1, deviceScale: 1, tileSize: 10, maxTiles: 20 }),
    ),
    /tile count limit/,
  );
});
