import assert from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { planCanvasTileInvalidation } from './canvas-tile-invalidation.mjs';
import { planCanvasTilePaintList } from './canvas-tile-paint-list.mjs';

const viewport = Object.freeze({ x: -4, y: -4, width: 10, height: 7 });
const options = Object.freeze({ zoom: 1, deviceScale: 1, tileSize: 4, bleed: 0 });

function shape(id, x, y, width = 1, height = 1, visualToken = 0) {
  return Object.freeze({ id, visualToken, paintBounds: Object.freeze({ x, y, width, height }) });
}

function frame(scene, settings = {}, view = viewport) {
  return Object.freeze({
    scene: Object.freeze(scene),
    viewport: view,
    options: Object.freeze({ ...options, ...settings }),
  });
}

function full(input) {
  return planCanvasTilePaintList(input.viewport, input.scene, input.options);
}

// Rebuild using only the prior tiles and the delta. Check minimality separately
// so an implementation that always repaints the entire frame cannot pass.
function reconstruct(previous, next, prior = full(previous), reset = false) {
  const delta = planCanvasTileInvalidation(previous, next);
  assert.equal(delta.complete, true);
  assert.equal(delta.resetLayout, reset);
  const tiles = [];
  for (const index of delta.retained) tiles[index] = prior.tiles[index];
  for (const { index, tile } of delta.refreshed) tiles[index] = tile;
  const rebuilt = { ...delta.metadata, tiles };
  const expected = full(next);
  assert.deepEqual(rebuilt, expected);

  const retain = [];
  const refresh = [];
  expected.tiles.forEach((tile, index) => {
    if (!reset && isDeepStrictEqual(tile, prior.tiles[index])) retain.push(index);
    else refresh.push(index);
  });
  assert.deepEqual(delta.retained, retain);
  assert.deepEqual(delta.refreshed.map(entry => entry.index), refresh);
  return rebuilt;
}

function refreshed(previous, next) {
  const result = planCanvasTileInvalidation(previous, next);
  assert.equal(result.complete, true);
  return result.refreshed.map(entry => entry.index);
}

test('retains empty tiles and equivalent copies, but compares identity, token type and exact bounds', () => {
  const a = shape('a', -3, -2, 4, 1, 1);
  const previous = frame([a]);
  const copy = structuredClone(previous);
  assert.deepEqual(refreshed(previous, copy), []);
  assert.deepEqual(refreshed(previous, frame([{ ...a, selection: 'ignored' }])), []);
  assert.deepEqual(refreshed(frame([]), frame([])), []);
  for (const changed of [
    { ...a, visualToken: 2 },
    { ...a, visualToken: '1' },
    { ...a, id: 'b' },
    shape('a', -2.75, -2, 4, 1, 1),
    shape('a', -3, -2, 4, 1.25, 1),
  ]) {
    const next = frame([changed]);
    assert.deepEqual(refreshed(previous, next), [0, 1]);
    reconstruct(previous, next);
  }
  assert.deepEqual(previous, copy);
});

test('refreshed contributors snapshot just the paint inputs and ignore unrelated payloads', () => {
  const key = 'x'.repeat(256);
  const original = shape(key, -1, -1, 2, 2, key);
  const mutable = structuredClone(original);
  Object.defineProperty(mutable, 'selection', { get() { assert.fail('read unrelated state'); } });
  const delta = planCanvasTileInvalidation(frame([]), frame([mutable]));
  assert.equal(delta.complete, true);
  assert.equal(delta.refreshed.length, 4);
  mutable.visualToken = 'later';
  mutable.paintBounds.x = 4;
  for (const { tile } of delta.refreshed) assert.deepEqual(tile.elements, [original]);
});

test('moves, additions and removals recompose every affected crop including newly empty ones', () => {
  const base = shape('base', -4, -4, 10, 7);
  const start = frame([base, shape('moving', -1, -1, 2, 2)]);
  const moved = frame([base, shape('moving', 4, 0, 2, 3)]);
  assert.deepEqual(refreshed(start, moved), [0, 1, 3, 4, 5]);
  reconstruct(start, moved);
  const deleted = frame([{ id: 'base', isDeleted: true }, moved.scene[1]]);
  assert.deepEqual(refreshed(moved, deleted), [0, 1, 2, 3, 4, 5]);
  const result = reconstruct(moved, deleted);
  assert.deepEqual(result.tiles[0].elements, []);
  assert.deepEqual(result.tiles[5].destinationCrop, { x: 4, y: 0, width: 2, height: 3 });
  assert.deepEqual(refreshed(deleted, frame([])), [5]);
  reconstruct(deleted, frame([]));
  reconstruct(frame([]), start);
});

test('a stacking change affects only tiles whose local contributor order changes', () => {
  const a = shape('a', -4, -3, 8, 1);
  const b = shape('b', 0, -3, 6, 1);
  const c = shape('c', -4, 1);
  const previous = frame([a, b, c]);
  assert.deepEqual(refreshed(previous, frame([c, a, b])), []);
  const next = frame([c, b, a]);
  assert.deepEqual(refreshed(previous, next), [1]);
  assert.deepEqual(reconstruct(previous, next).tiles[1].elements, [b, a]);
});

test('half-open edges, negative coordinates and bleed use the full planner intersection rules', () => {
  const view = { x: -4, y: -4, width: 8, height: 4 };
  for (const [x, y, bleed, affected] of [
    [-1, -2, 0, [0]], [0, -2, 0, [1]], [0, -2, 1, [0, 1]],
    [-5, -4, 1, [0]], [-6, -4, 1, []], [1, -2, 1, [1]],
    [-2, -2, 1, [0]], [-1, 1, 1, []], [5, 1, 1, []],
  ]) {
    const before = frame([shape('edge', x, y)], { bleed }, view);
    const after = frame([shape('edge', x, y, 1, 1, 'changed')], { bleed }, view);
    assert.deepEqual(refreshed(before, after), affected);
    reconstruct(before, after);
  }
});

test('scale and layout changes discard the prior grid, including matching empty cells', () => {
  const before = frame([shape('a', -3, -3)]);
  for (const after of [
    frame(before.scene, { zoom: 1.25 }),
    frame(before.scene, { zoom: 2, deviceScale: 0.5 }),
    frame(before.scene, { deviceScale: 1.5 }),
    frame(before.scene, { tileSize: 5 }),
    frame(before.scene, { bleed: 1 }),
    frame(before.scene, {}, { ...viewport, x: -3 }),
    frame(before.scene, {}, { ...viewport, height: 6 }),
    frame(before.scene, {}, { ...viewport, width: 4, height: 1 }),
  ]) {
    reconstruct(before, after, full(before), true);
  }
  reconstruct(before, frame(before.scene, { maxReferences: 1, maxTiles: 6 }));
  reconstruct(frame([]), frame([], { maxReferences: 0 }));
});

test('rejects malformed or over-budget frames on either side without a partial delta', () => {
  const a = shape('a', -1, -1, 2, 2);
  const good = frame([a], { maxTiles: 6, maxReferences: 4 });
  const oversized = Array(16_385);
  let reads = 0;
  Object.defineProperty(oversized, 0, { get() { reads++; return a; } });
  const accessor = { ...a, get visualToken() { reads++; return 0; } };
  const inherited = Object.assign(Object.create({ visualToken: 0 }), { id: 'a', paintBounds: a.paintBounds });
  const invalid = [
    null, {}, { ...good, scene: null }, frame([null]), frame(Array(1)), frame(oversized),
    frame([a, a]), frame([a, { id: 'a', isDeleted: true }]), frame([{ ...a, isDeleted: 1 }]),
    frame([accessor]), frame([inherited]), frame([{ id: 'no-token', paintBounds: a.paintBounds }]),
    frame([shape('', -1, -1)]), frame([shape('x'.repeat(257), -1, -1)]),
    frame([shape('a', Infinity, 0)]), frame([shape('a', 0, 0, 0)]), frame([shape('a', 1e20, 0)]),
    frame([], { zoom: NaN }), frame([], { bleed: -1 }), frame([], { tileSize: 0 }),
    frame([], {}, { ...viewport, x: Number.MAX_VALUE }), frame([a], { maxReferences: 3 }),
    frame([a], { maxTiles: 5 }), frame([], { maxTiles: 4097 }), frame([], { maxReferences: 65_537 }),
    ...[null, undefined, false, {}, [], NaN, -1, 0.5, 2 ** 53, '', 'x'.repeat(257)]
      .map(visualToken => frame([{ ...a, visualToken }])),
  ];
  for (const bad of invalid) {
    assert.deepEqual(planCanvasTileInvalidation(bad, good), { complete: false, failedFrame: 'previous' });
    assert.deepEqual(planCanvasTileInvalidation(good, bad), { complete: false, failedFrame: 'next' });
  }
  assert.equal(reads, 0);
  reconstruct(good, good);
});

test('accepts exact fixture limits and rejects excess references without publishing any tiles', () => {
  const view = { x: 0, y: 0, width: 256, height: 256 };
  const all = Array.from({ length: 17 }, (_, i) => shape(String(i), 0, 0, 256, 256));
  const exact = frame(all.slice(0, 16), {}, view);
  const result = planCanvasTileInvalidation(exact, exact);
  assert.equal(result.complete, true);
  assert.equal(result.retained.length, 4096);
  assert.equal(result.metadata.referenceCount, 65_536);
  assert.deepEqual(planCanvasTileInvalidation(exact, frame(all, {}, view)), { complete: false, failedFrame: 'next' });
  const tombstones = frame(Array.from({ length: 16_384 }, (_, i) => ({ id: String(i), isDeleted: true })));
  assert.deepEqual(refreshed(tombstones, frame([])), []);
});

test('seeded edit sequences reconstruct every full plan from the last reconstructed frame', () => {
  let seed = 0x71e5;
  function pick(n) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * n);
  }
  const position = () => (pick(48) - 24) / 2;
  const randomShape = id => shape(id, position(), position(), 1 + pick(6), 1 + pick(5));
  for (const settings of [{}, { zoom: 0.75, deviceScale: 2, bleed: 1 }, { zoom: 1.125, tileSize: 3, bleed: 4 }]) {
    const view = { x: -7.5, y: -5.25, width: 17, height: 12.5 };
    let previous = frame(Array.from({ length: 12 }, (_, i) => randomShape(String(i))), settings, view);
    let rebuilt = full(previous);
    for (let step = 0; step < 120; step++) {
      const scene = structuredClone(previous.scene);
      const index = pick(scene.length);
      const element = scene[index];
      switch (step % 6) {
        case 0: element.visualToken++; break;
        case 1: element.paintBounds.x = position(); break;
        case 2: scene.splice(pick(scene.length), 0, scene.splice(index, 1)[0]); break;
        case 3: scene.splice(index, 1); break;
        case 4: scene.push(randomShape('added-' + step)); break;
        case 5: element.paintBounds.height = 1 + pick(8); break;
      }
      const next = frame(scene, settings, view);
      rebuilt = reconstruct(previous, next, rebuilt);
      previous = next;
    }
  }
});
