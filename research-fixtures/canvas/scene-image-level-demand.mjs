// Use the 40 MP ceiling from ADR 0300 as a synthetic input bound. With each
// axis at most 40,000,000, all cross products fit exactly in safe integers.
const MAX_PIXELS = 40_000_000;
const MAX_PLACEMENTS = 1024;
const MAX_LEVELS = 32;
const MAX_TILES = 4096;

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const identifier = value => typeof value === 'string' && value.length > 0 && value.length <= 128;
const dimension = value => Number.isSafeInteger(value) && value > 0 && value <= MAX_PIXELS;

function readAsset(input, assets) {
  if (!record(input)) throw new TypeError('missing image metadata');
  const { id, version, width, height, levels: supplied } = input;
  if (!dimension(width) || !dimension(height) || width * height > MAX_PIXELS ||
      !identifier(id) || !identifier(version) || !Array.isArray(supplied)) {
    throw new TypeError('invalid image metadata');
  }
  const count = supplied.length;
  if (!count) throw new TypeError('missing image levels');
  if (count > MAX_LEVELS) throw new RangeError('level limit exceeded');

  const levels = [];
  for (let i = 0; i < count; i++) {
    const item = supplied[i];
    if (!record(item)) throw new TypeError('missing image level');
    const { width: w, height: h, tileWidth, tileHeight } = item;
    if (!dimension(w) || w > width || !dimension(h) || h > height ||
        !dimension(tileWidth) || !dimension(tileHeight)) {
      throw new TypeError('invalid image level');
    }
    levels.push(Object.freeze({ width: w, height: h, tileWidth, tileHeight }));
  }
  levels.sort((a, b) => a.width * a.height - b.width * b.height || a.width - b.width);
  const full = levels.at(-1);
  if (full.width !== width || full.height !== height) {
    throw new TypeError('missing full resolution');
  }
  for (let i = 1; i < levels.length; i++) {
    if (levels[i].width === levels[i - 1].width && levels[i].height === levels[i - 1].height) {
      throw new TypeError('ambiguous resolution');
    }
  }

  // Compare only the normalized numeric fields. Reuse the same level objects
  // for matching declarations so each one identifies exactly one tile grid.
  const key = JSON.stringify([id, version]);
  const known = assets.get(key);
  if (known) {
    if (known.levels.length !== count || levels.some((level, i) => {
      const other = known.levels[i];
      return level.width !== other.width || level.height !== other.height ||
        level.tileWidth !== other.tileWidth || level.tileHeight !== other.tileHeight;
    })) {
      throw new TypeError('conflicting metadata for one asset version');
    }
    return known;
  }
  const asset = { id, version, width, height, levels };
  assets.set(key, asset);
  return asset;
}

function selectLevel(asset, source, output) {
  if (!record(source) || !record(output)) throw new TypeError('missing source or output');
  const { x, y, width, height } = source;
  const { width: targetWidth, height: targetHeight } = output;
  if (!dimension(width) || !dimension(height) ||
      !dimension(targetWidth) || !dimension(targetHeight) ||
      !Number.isSafeInteger(x) || x < 0 || x > asset.width - width ||
      !Number.isSafeInteger(y) || y < 0 || y > asset.height - height) {
    throw new TypeError('expected a clipped source window and positive output dimensions');
  }
  // Compare the exact projected window size, before rounding to tile bounds.
  const chosen = asset.levels.find(candidate =>
    width * candidate.width >= targetWidth * asset.width &&
    height * candidate.height >= targetHeight * asset.height);
  const level = chosen ?? asset.levels.at(-1);
  const dx = asset.width * level.tileWidth;
  const dy = asset.height * level.tileHeight;
  const tileRange = {
    x0: Math.floor(x * level.width / dx),
    y0: Math.floor(y * level.height / dy),
    x1: Math.ceil((x + width) * level.width / dx),
    y1: Math.ceil((y + height) * level.height / dy),
  };
  return { level, undersampled: !chosen, tileRange };
}

// Coverage changes only at range boundaries. Within each horizontal band,
// visit ranges from left to right and keep just their previously uncovered
// columns. At most 2n distinct edges for n placements bound this scan to
// O(n²) work, independent of how many tile rows the windows span.
function planBands(groups, maxTiles) {
  const bands = [];
  let count = 0;
  for (const { assetId, version, level, ranges } of groups) {
    const edges = [...new Set(ranges.flatMap(r => [r.y0, r.y1]))].sort((a, b) => a - b);
    ranges.sort((a, b) => a.x0 - b.x0);
    for (let i = 1; i < edges.length; i++) {
      const y0 = edges[i - 1];
      const y1 = edges[i];
      const spans = [];
      let end = 0;
      for (const r of ranges) {
        if (r.y0 > y0 || r.y1 <= y0 || r.x1 <= end) continue;
        const x0 = Math.max(end, r.x0);
        count += (r.x1 - x0) * (y1 - y0);
        if (count > maxTiles) throw new RangeError('tile limit exceeded');
        spans.push({ x0, x1: r.x1 });
        end = r.x1;
      }
      if (spans.length) bands.push({ assetId, version, level, y0, y1, spans });
    }
  }
  return bands;
}

/**
 * Estimate one already scoped synthetic scene without reading image data.
 * Each placement supplies { asset, source, output }. An asset has string id
 * and version, full width and height, and levels including full resolution.
 * Each level supplies width, height, tileWidth and tileHeight in level pixels.
 * Source is a half-open { x, y, width, height } in full-resolution pixels.
 * Output is the requested { width, height } for that window. All are integers.
 *
 * Placements stay in input order. Prefer least pixel area, then least width.
 * An undersampled placement uses full resolution. Tile ranges exclude x1/y1.
 * Unique tiles follow first use of each asset version and level, then row
 * and column. maxTiles can lower the global limit, including to zero.
 */
export function estimateSceneImageLevelDemand(input, options = {}) {
  if (!Array.isArray(input) || !record(options)) throw new TypeError('invalid demand input');
  const count = input.length;
  if (count > MAX_PLACEMENTS) throw new RangeError('placement limit exceeded');
  const { maxTiles = MAX_TILES } = options;
  if (!Number.isSafeInteger(maxTiles) || maxTiles < 0 || maxTiles > MAX_TILES) {
    throw new RangeError('invalid tile limit');
  }

  const assets = new Map();
  const groups = new Map();
  const placements = [];
  for (let i = 0; i < count; i++) {
    const item = input[i];
    if (!record(item)) throw new TypeError('invalid placement');
    const asset = readAsset(item.asset, assets);
    const selection = selectLevel(asset, item.source, item.output);
    placements.push(selection);
    const { level, tileRange } = selection;
    if (!groups.has(level)) {
      groups.set(level, { assetId: asset.id, version: asset.version, level, ranges: [] });
    }
    groups.get(level).ranges.push(tileRange);
  }

  const bands = planBands(groups.values(), maxTiles);
  const tiles = [];
  let decodedPixels = 0;
  for (const { assetId, version, level, y0, y1, spans } of bands) {
    const { tileWidth, tileHeight } = level;
    for (let row = y0; row < y1; row++) {
      const height = Math.min(tileHeight, level.height - row * tileHeight);
      for (const { x0, x1 } of spans) {
        for (let column = x0; column < x1; column++) {
          const width = Math.min(tileWidth, level.width - column * tileWidth);
          tiles.push({ assetId, version, level, column, row, width, height });
          decodedPixels += width * height;
        }
      }
    }
  }
  return { placements, tiles, tileCount: tiles.length, decodedPixels };
}
