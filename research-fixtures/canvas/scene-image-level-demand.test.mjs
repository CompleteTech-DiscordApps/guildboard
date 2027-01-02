import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateSceneImageLevelDemand as estimate } from './scene-image-level-demand.mjs';

const level = (width, height, tileWidth, tileHeight) => ({ width, height, tileWidth, tileHeight });
const windowAt = (x, y, width, height) => ({ x, y, width, height });
const placement = (asset, source, width, height) => ({ asset, source, output: { width, height } });
const small = level(3, 2, 2, 2);
const middle = level(6, 4, 3, 2);
const full = level(11, 7, 4, 3);
const image = { id: 'poster', version: 'v1', width: 11, height: 7, levels: [full, small, middle] };
const whole = windowAt(0, 0, 11, 7);

test('no visible placements need no tiles', () => {
  assert.deepEqual(estimate([], { maxTiles: 0 }), {
    placements: [], tiles: [], tileCount: 0, decodedPixels: 0,
  });
});

test('each placement picks the smallest sufficient supplied level on both axes', () => {
  const requests = [[3, 2], [4, 1], [1, 3], [6, 4], [7, 1], [1, 5], [11, 7], [12, 1], [1, 8]];
  const result = estimate(requests.map(([w, h]) => placement(image, whole, w, h)));
  assert.deepEqual(result.placements.map(p => p.level),
    [small, middle, middle, middle, full, full, full, full, full]);
  assert.deepEqual(result.placements.map(p => p.undersampled),
    [false, false, false, false, false, false, false, true, true]);
  assert.equal(result.tileCount, 2 + 4 + 9);
  assert.equal(result.decodedPixels, 3 * 2 + 6 * 4 + 11 * 7);
});

test('level choice uses the window extent before rounding either edge to pixels or tiles', () => {
  const strip = windowAt(1, 0, 5, 7);
  const result = estimate([2, 3, 5, 6].map(w => placement(image, strip, w, 2)));
  // At the middle level the strip spans 30/11 pixels, even though it touches four.
  assert.deepEqual(result.placements.map(p => [p.level, p.undersampled]),
    [[middle, false], [full, false], [full, false], [full, true]]);
  assert.deepEqual(result.placements[0].tileRange, { x0: 0, y0: 0, x1: 2, y1: 2 });
});

test('touching windows at exact scaled tile edges stay half-open on each axis', () => {
  const asset = { ...image, width: 12, height: 8, levels: [middle, level(12, 8, 5, 3)] };
  const result = estimate([
    placement(asset, windowAt(0, 0, 6, 4), 3, 2),
    placement(asset, windowAt(6, 4, 6, 4), 3, 2),
  ], { maxTiles: 2 });
  assert.deepEqual(result.placements.map(p => p.tileRange), [
    { x0: 0, y0: 0, x1: 1, y1: 1 }, { x0: 1, y0: 1, x1: 2, y1: 2 },
  ]);
  assert.deepEqual(result.tiles.map(t => [t.column, t.row]), [[0, 0], [1, 1]]);
  assert.equal(result.decodedPixels, 12);
});

test('charges whole intersected tiles but only the real pixels at odd image edges', () => {
  const result = estimate([placement(image, windowAt(7, 5, 4, 2), 4, 2)]);
  assert.deepEqual(result.placements[0].tileRange, { x0: 1, y0: 1, x1: 3, y1: 3 });
  assert.deepEqual(result.tiles.map(t => [t.column, t.row, t.width, t.height]), [
    [1, 1, 4, 3], [2, 1, 3, 3], [1, 2, 4, 1], [2, 2, 3, 1],
  ]);
  assert.equal(result.decodedPixels, 28);
});

test('deduplication uses the asset, version and resolution, independent of metadata order', () => {
  const a = { ...image, id: 'a/b', version: 'c' };
  const same = structuredClone(a);
  same.levels.reverse();
  const assets = [a, same, { ...a, id: 'a' }, { ...a, version: 'b/c' },
    { ...a, id: 'a', version: 'b/c' }];
  const input = assets.map(asset => placement(asset, whole, 3, 2));
  const before = structuredClone(input);
  const result = estimate(input);
  assert.deepEqual(input, before);
  assert.equal(result.tileCount, 8);
  assert.equal(result.decodedPixels, 24);
  assert.deepEqual(result.tiles.filter(t => t.column === 0).map(t => [t.assetId, t.version]),
    [['a/b', 'c'], ['a', 'c'], ['a/b', 'b/c'], ['a', 'b/c']]);
  same.levels[1].width = 1;
  assert.deepEqual(result.placements[1].level, small);
});

test('conflicts on unused levels fail without affecting the next call', () => {
  const first = placement(image, whole, 3, 2);
  for (const changed of [
    { levels: [small, full] },
    { levels: [small, { ...middle, tileHeight: 1 }, full] },
    { levels: [small, { ...middle, width: 7 }, full] },
    { width: 12, levels: [small, middle, { ...full, width: 12 }] },
  ]) {
    const other = placement({ ...image, ...changed }, whole, 3, 2);
    const before = structuredClone([first, other]);
    assert.throws(() => estimate([first, other]), /conflicting/);
    assert.deepEqual([first, other], before);
    other.asset.version = 'v2';
    // For the wider version, 11 of 12 source columns no longer fill three
    // output columns at the small level. Its request needs the middle level.
    const result = estimate([first, other]);
    assert.deepEqual(result.placements[1].level, changed.width ? middle : small);
    assert.equal(result.decodedPixels, changed.width ? 6 + 24 : 6 + 6);
  }
});

test('rejects invalid or ambiguous level lists, identifiers and dimensions', () => {
  for (const fields of [
    { id: '' }, { id: 'x'.repeat(129) }, { version: null }, { version: 1 },
    { version: 'x'.repeat(129) }, { width: 0 }, { height: 7.5 }, { levels: null },
    { levels: [] }, { levels: [small] }, { levels: [full, full] }, { levels: [full, null] },
    { levels: [full, { ...full, tileWidth: 1 }] }, { levels: [full, level(12, 1, 1, 1)] },
    { levels: [full, level(1, 8, 1, 1)] }, { levels: new Array(2) },
    ...[0, -1, 1.5, '1', NaN, Infinity, Number.MAX_SAFE_INTEGER].flatMap(value =>
      ['width', 'height', 'tileWidth', 'tileHeight'].map(field =>
        ({ levels: [full, { ...small, [field]: value }] }))),
  ]) {
    assert.throws(() => estimate([placement({ ...image, ...fields }, whole, 1, 1)]), TypeError);
  }
});

test('rejects malformed placements and windows that would require clipping', () => {
  const valid = placement(image, whole, 1, 1);
  for (const item of [null, {}, { ...valid, asset: null }, { ...valid, output: null },
    { ...valid, source: null }, ...[
      windowAt(-1, 0, 1, 1), windowAt(0, -1, 1, 1), windowAt(1, 0, 11, 1),
      windowAt(0, 6, 1, 2), windowAt(0.5, 1, 1, 1), windowAt(0, 0, 1, 0),
      windowAt(0, NaN, 1, 1), windowAt(0, 0, Number.MAX_SAFE_INTEGER, 1),
    ].map(source => ({ ...valid, source })),
    ...[0, -1, '1', 1.1, Infinity, NaN, Number.MAX_SAFE_INTEGER].flatMap(n =>
      [placement(image, whole, n, 1), placement(image, whole, 1, n)]),
  ]) {
    assert.throws(() => estimate([valid, item]), TypeError);
  }
  for (const items of [null, {}, new Array(1)]) assert.throws(() => estimate(items), TypeError);
  for (const options of [null, 1, []]) assert.throws(() => estimate([], options), TypeError);
});

test('accepts the largest metadata list and image area and rejects one row more', () => {
  const levels = Array.from({ length: 32 }, (_, i) => level((i + 1) * 250, 5000, 8000, 5000));
  const asset = {
    id: 'a'.repeat(128), version: 'b'.repeat(128), width: 8000, height: 5000, levels,
  };
  const input = placement(asset, windowAt(0, 0, 8000, 5000), 8000, 5000);
  assert.equal(estimate([input]).decodedPixels, 40_000_000);
  const oversize = { ...asset, height: 5001, levels: [level(8000, 5001, 8000, 5001)] };
  assert.throws(() => estimate([{ ...input, asset: oversize }]), /invalid image metadata/);
});

test('rejects oversized inputs before traversal and giant ranges before expansion', () => {
  assert.throws(() => estimate(new Array(1025)), /placement limit/);
  const many = { ...image, levels: new Array(33) };
  assert.throws(() => estimate([placement(many, whole, 1, 1)]), /level limit/);
  for (const maxTiles of [-1, 0.5, 4097, Infinity, null, '1']) {
    assert.throws(() => estimate([], { maxTiles }), RangeError);
  }
  const width = 40_000_000;
  const asset = { ...image, width, height: 1, levels: [level(width, 1, 1, 1)] };
  const huge = placement(asset, windowAt(0, 0, width, 1), 1, 1);
  assert.throws(() => estimate([huge]), /tile limit/);
  const last = placement(asset, windowAt(width - 1, 0, 1, 1), 1, 1);
  assert.equal(estimate([last]).tiles[0].column, width - 1);
});

test('the global limit counts the exact union even with many repeats and partial overlaps', () => {
  const asset = { ...image, id: 'square', width: 64, height: 64, levels: [level(64, 64, 1, 1)] };
  const left = placement(asset, windowAt(0, 0, 48, 64), 1, 1);
  const right = placement(asset, windowAt(16, 0, 48, 64), 1, 1);
  const input = [...Array(1023).fill(left), right];
  assert.equal(estimate(input).tileCount, 4096);
  assert.throws(() => estimate(input, { maxTiles: 4095 }), /tile limit/);
  assert.throws(() => estimate([left, right, placement(image, whole, 1, 1)]), /tile limit/);
});

test('equal-area alternatives use the narrower resolution first when both fit', () => {
  const wide = level(6, 2, 8, 9);
  const tall = level(3, 4, 8, 9);
  const asset = { ...image, levels: [wide, full, tall] };
  const input = [placement(asset, whole, 3, 2), placement(asset, whole, 4, 2)];
  const result = estimate(input);
  assert.deepEqual(result.placements.map(p => p.level), [tall, wide]);
  assert.equal(result.decodedPixels, 24);
  assert.deepEqual(result, oracle(input));
});

// For a single small asset, scan all supplied resolutions and every tile. Project
// tile edges back into the source and test positive overlap without tile indices
// derived from the window. The same grid cell can match several placements.
function oracle(input) {
  const asset = input[0].asset;
  const placements = input.map(({ source, output }) => {
    let best;
    for (const candidate of asset.levels) {
      if (candidate.width * source.width / asset.width < output.width ||
          candidate.height * source.height / asset.height < output.height) continue;
      const area = candidate.width * candidate.height;
      if (!best || area < best.width * best.height ||
          (area === best.width * best.height && candidate.width < best.width)) best = candidate;
    }
    return {
      level: best ?? asset.levels.find(l => l.width === asset.width && l.height === asset.height),
      undersampled: !best,
      tileRange: { x0: Infinity, y0: Infinity, x1: 0, y1: 0 },
    };
  });
  const tiles = [];
  let decodedPixels = 0;
  for (const chosen of new Set(placements.map(p => p.level))) {
    const { width, height, tileWidth, tileHeight } = chosen;
    for (let y = 0; y < height; y += tileHeight) {
      for (let x = 0; x < width; x += tileWidth) {
        const right = Math.min(width, x + tileWidth);
        const bottom = Math.min(height, y + tileHeight);
        const column = x / tileWidth;
        const row = y / tileHeight;
        let needed = false;
        for (const [index, p] of placements.entries()) {
          if (p.level !== chosen) continue;
          const s = input[index].source;
          if (right * asset.width / width <= s.x || x * asset.width / width >= s.x + s.width ||
              bottom * asset.height / height <= s.y ||
              y * asset.height / height >= s.y + s.height) {
            continue;
          }
          needed = true;
          const r = p.tileRange;
          r.x0 = Math.min(r.x0, column);
          r.y0 = Math.min(r.y0, row);
          r.x1 = Math.max(r.x1, column + 1);
          r.y1 = Math.max(r.y1, row + 1);
        }
        if (needed) {
          tiles.push({ assetId: asset.id, version: asset.version, level: chosen,
            column, row, width: right - x, height: bottom - y });
          decodedPixels += (right - x) * (bottom - y);
        }
      }
    }
  }
  return { placements, tiles, tileCount: tiles.length, decodedPixels };
}

function checkAgainstOracle(input) {
  const expected = oracle(input);
  assert.deepEqual(estimate(input, { maxTiles: expected.tileCount }), expected);
  assert.throws(() => estimate(input, { maxTiles: expected.tileCount - 1 }), /tile limit/);
}

test('exhaustive small windows, output sizes and overlapping pairs match a tile scan', () => {
  const asset = { id: 'grid', version: '1', width: 5, height: 3,
    levels: [level(3, 2, 2, 1), level(5, 3, 2, 2), level(2, 1, 3, 2)] };
  const windows = [];
  for (let x = 0; x < asset.width; x++) {
    for (let y = 0; y < asset.height; y++) {
      for (let w = 1; w <= asset.width - x; w++) {
        for (let h = 1; h <= asset.height - y; h++) windows.push(windowAt(x, y, w, h));
      }
    }
  }
  for (const a of windows) {
    for (let w = 1; w <= asset.width + 1; w++) {
      for (let h = 1; h <= asset.height + 1; h++) {
        const request = placement(asset, a, w, h);
        checkAgainstOracle([request]);
        checkAgainstOracle([request, placement(asset, a, 1, 1)]);
      }
    }
    for (const b of windows) {
      checkAgainstOracle([placement(asset, a, a.width, a.height),
        placement(asset, b, b.width, b.height)]);
    }
  }
});
