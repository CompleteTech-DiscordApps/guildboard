import assert from 'node:assert/strict';
import test from 'node:test';
import { planCanvasTilePaintList } from './canvas-tile-paint-list.mjs';
import { planRenderTileCoverage } from './render-tile-coverage.mjs';

const viewport = Object.freeze({ x: 0, y: 0, width: 8, height: 4 });
const options = Object.freeze({ zoom: 1, deviceScale: 1, tileSize: 4, bleed: 1 });

function shape(id, x, y, width = 1, height = 1) {
  return Object.freeze({ id, paintBounds: Object.freeze({ x, y, width, height }) });
}

function ids(plan) {
  return plan.tiles.map(tile => tile.elements.map(element => element.id));
}

test('retains scene order, including work outside crops and the viewport, without painting tombstones', () => {
  const scene = Object.freeze([
    shape('z', 4, 2), // Only the bleed of the left tile sees this.
    { id: 'gone', isDeleted: true },
    shape('outer', -1, 1),
    shape('a', 3, 0, 2, 4),
    shape('outside', 9, 0),
  ]);
  const plan = planCanvasTilePaintList(viewport, scene, options);
  assert.deepEqual(ids(plan), [['z', 'outer', 'a'], ['z', 'a']]);
  assert.equal(plan.tiles[0].elements[0], scene[0]);
  assert.equal(plan.tiles[1].elements[1], scene[3]);
  assert.equal(plan.uniqueElementCount, 3);
  assert.equal(plan.referenceCount, 5);
  assert.deepEqual(plan.tiles[0].destinationCrop, { x: 0, y: 0, width: 4, height: 4 });
  assert.deepEqual(plan.tiles[0].renderArea, { x: -1, y: -1, width: 6, height: 6 });
});

test('mere edge and corner contact is excluded on all sides of the expanded area', () => {
  const scene = [
    shape('left', -2, 0), shape('right', 9, 0),
    shape('top', 0, -2), shape('bottom', 0, 5), shape('corner', -2, -2),
    shape('ends at second', 2, 1), shape('starts after first', 5, 1),
    shape('sliver', 4.999, 1, 0.01),
  ];
  assert.deepEqual(ids(planCanvasTilePaintList(viewport, scene, options)),
    [['ends at second', 'sliver'], ['starts after first', 'sliver']]);
  assert.deepEqual(ids(planCanvasTilePaintList(viewport, [shape('seam', 4, 1)], { ...options, bleed: 0 })),
    [[], ['seam']]);
});

test('keeps empty tiles and charges only live intersections against a zero reference budget', () => {
  const empty = { ...options, maxReferences: 0 };
  for (const scene of [[], [{ id: 'gone', isDeleted: true }, shape('far', -100, 0)]]) {
    const plan = planCanvasTilePaintList(viewport, scene, empty);
    assert.deepEqual(ids(plan), [[], []]);
    assert.notEqual(plan.tiles[0].elements, plan.tiles[1].elements);
    assert.equal(plan.referenceCount, 0);
    assert.equal(plan.uniqueElementCount, 0);
  }
  assert.throws(() => planCanvasTilePaintList(viewport, [shape('bleed', -1, 0)], empty), /reference limit/);
});

test('rejects over-budget plans as a whole, then accepts exact budgets with the same inputs', () => {
  const view = Object.freeze({ x: -2.5, y: -1.5, width: 8, height: 5 });
  const scene = Object.freeze([shape('small', -2, -1), shape('all', -100, -100, 200, 200)]);
  const exact = Object.freeze({ ...options, zoom: 0.75, deviceScale: 2, maxTiles: 12, maxReferences: 13 });
  assert.throws(() => planCanvasTilePaintList(view, scene, { ...exact, maxTiles: 11 }), /tile count limit/);
  assert.throws(() => planCanvasTilePaintList(view, scene, { ...exact, maxReferences: 12 }), /reference limit/);
  const plan = planCanvasTilePaintList(view, scene, exact);
  assert.equal(plan.tiles.length, 12);
  assert.equal(plan.referenceCount, 13);
  assert.equal(plan.uniqueElementCount, 2);
  assert.deepEqual(ids(plan)[0], ['small', 'all']);
  for (const tile of plan.tiles.slice(1)) assert.deepEqual(tile.elements, [scene[1]]);
});

test('bounds work even with sparse inputs, excessive caller budgets or many spanning elements', () => {
  assert.throws(() => planCanvasTilePaintList(viewport, Array(1_000_000), options), /scene limit/);
  for (const maxReferences of [-1, 1.5, null, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => planCanvasTilePaintList(viewport, [], { ...options, maxReferences }), /reference limit/);
  }
  assert.throws(() => planCanvasTilePaintList(viewport, [], { ...options, maxTiles: 1e9 }), /tile count limit/);
  const large = { x: 0, y: 0, width: 256, height: 256 };
  const scene = Array.from({ length: 17 }, (_, i) => shape(String(i), 0, 0, 256, 256));
  assert.throws(() => planCanvasTilePaintList(large, scene, options), /reference limit/);
  const full = planCanvasTilePaintList(large, scene.slice(0, 16), options);
  assert.equal(full.tiles.length, 4096);
  assert.equal(full.uniqueElementCount, 16);
  assert.equal(full.referenceCount, 65_536);
  for (const tile of full.tiles) assert.equal(tile.elements.length, 16);
});

test('rejects malformed records, duplicate IDs, unsafe geometry and invalid coverage options', () => {
  const valid = shape('one', 0, 0);
  for (const scene of [null, [null], Array(1), [valid, valid], [shape('', 0, 0)],
    [{ ...valid, isDeleted: 'false' }], [{ id: 'missing' }], [shape('bad', NaN, 0)],
    [shape('bad', 0, 0, -1)], [shape('bad', 0, 0, 1, 0)], [shape('bad', 1e308, 0, 1e308)]]) {
    assert.throws(() => planCanvasTilePaintList(viewport, scene, options), /scene|element|bounds/);
  }
  assert.throws(() => planCanvasTilePaintList(viewport, [shape('bad', 5e15, 0)], { ...options, zoom: 2 }),
    /bounds/);
  assert.throws(() => planCanvasTilePaintList(viewport, [], { ...options, zoom: 0 }), /zoom/);
  assert.throws(() => planCanvasTilePaintList(viewport, [], { ...options, maxTiles: 0 }), /tile count limit/);
});

// Independent brute-force oracle. Scan the entire scene for every render area.
function oracle(view, scene, settings) {
  const coverage = planRenderTileCoverage(view, settings);
  const { scale } = coverage;
  const seen = new Set();
  let referenceCount = 0;
  const tiles = coverage.tiles.map(tile => {
    const area = tile.renderArea;
    const elements = scene.filter(({ isDeleted, paintBounds: b }) => !isDeleted &&
      b.x * scale < area.x + area.width && (b.x + b.width) * scale > area.x &&
      b.y * scale < area.y + area.height && (b.y + b.height) * scale > area.y);
    for (const element of elements) seen.add(element.id);
    referenceCount += elements.length;
    return { ...tile, elements };
  });
  return { ...coverage, tiles, referenceCount, uniqueElementCount: seen.size };
}

test('matches a seeded intersection oracle with fractional scales, partial tiles and wide bleed', () => {
  let seed = 0x5eed;
  function pick(limit) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * limit);
  }
  for (let run = 0; run < 100; run++) {
    const view = { x: -pick(40) / 3, y: -pick(40) / 3, width: 1 + pick(16), height: 1 + pick(12) };
    const settings = {
      zoom: [0.5, 0.75, 1, 1.125][pick(4)], deviceScale: [1, 1.25, 2][pick(3)],
      tileSize: 1 + pick(7), bleed: pick(6),
    };
    const scene = Array.from({ length: pick(20) }, (_, i) => ({
      ...shape(String(i), (pick(120) - 60) / 3, (pick(120) - 60) / 3,
        (1 + pick(32)) / 4, (1 + pick(32)) / 4),
      isDeleted: pick(5) === 0,
    }));
    assert.deepEqual(planCanvasTilePaintList(view, scene, settings), oracle(view, scene, settings),
      `seed 0x5eed, scene ${run}`);
  }
});
