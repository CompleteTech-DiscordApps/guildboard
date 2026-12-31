import { planRenderTileCoverage } from './render-tile-coverage.mjs';

// Local fixture ceilings, including tombstones in the input work limit.
const MAX_SCENE_ENTRIES = 16_384;
const MAX_TILES = 4096;
const MAX_REFERENCES = 65_536;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function projectBounds(bounds, scale) {
  if (!isRecord(bounds)) throw new TypeError('missing paint bounds');
  const { x, y, width, height } = bounds;
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw new TypeError('paint bounds must be a finite positive rectangle');
  }

  const left = x * scale;
  const top = y * scale;
  const right = (x + width) * scale;
  const bottom = (y + height) * scale;
  if (!(left < right && top < bottom) ||
      ![left, top, right, bottom].every(edge => Math.abs(edge) <= Number.MAX_SAFE_INTEGER)) {
    throw new RangeError('unsafe projected paint bounds');
  }
  return { left, top, right, bottom };
}

function firstMatch(count, matches) {
  let low = 0;
  let high = count;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (matches(mid)) high = mid;
    else low = mid + 1;
  }
  return low;
}

/**
 * Plan an accepted scene in paint order. Live entries supply conservative
 * paintBounds { x, y, width, height } in board coordinates. Tile elements
 * are references to the original entries. Treat them as read-only.
 * maxTiles and maxReferences may lower the fixture ceilings. A rejected
 * plan throws without publishing any partial lists or modifying the inputs.
 */
export function planCanvasTilePaintList(viewport, scene, options = {}) {
  if (!Array.isArray(scene)) throw new TypeError('scene must be an array');
  const count = scene.length;
  if (count > MAX_SCENE_ENTRIES) throw new RangeError('scene limit exceeded');
  if (!isRecord(options)) throw new TypeError('tile options must be an object');
  const { maxTiles = MAX_TILES, maxReferences = MAX_REFERENCES } = options;
  if (!Number.isSafeInteger(maxTiles) || maxTiles < 1 || maxTiles > MAX_TILES) {
    throw new RangeError('invalid tile count limit');
  }
  if (!Number.isSafeInteger(maxReferences) || maxReferences < 0 || maxReferences > MAX_REFERENCES) {
    throw new RangeError('invalid reference limit');
  }

  const { zoom, deviceScale, tileSize, bleed } = options;
  const coverage = planRenderTileCoverage(viewport, { zoom, deviceScale, tileSize, bleed, maxTiles });
  const { tiles, scale } = coverage;
  const columns = tiles.at(-1).column + 1;
  const rows = tiles.at(-1).row + 1;
  const seen = new Set();
  const spans = [];
  let referenceCount = 0;

  for (let index = 0; index < count; index++) {
    const element = scene[index];
    if (!isRecord(element)) throw new TypeError('invalid scene element');
    const { id, isDeleted = false } = element;
    if (typeof id !== 'string' || id.length === 0 || seen.has(id) || typeof isDeleted !== 'boolean') {
      throw new TypeError('expected a unique element id and optional boolean deletion flag');
    }
    seen.add(id);
    if (isDeleted) continue;

    // Render edges increase along each axis, even when bleed exceeds a
    // tile. Search the first row and column for half-open overlap ranges.
    const { left, top, right, bottom } = projectBounds(element.paintBounds, scale);
    const x0 = firstMatch(columns, i => {
      const area = tiles[i].renderArea;
      return area.x + area.width > left;
    });
    const x1 = firstMatch(columns, i => tiles[i].renderArea.x >= right);
    if (x0 === x1) continue;
    const y0 = firstMatch(rows, i => {
      const area = tiles[i * columns].renderArea;
      return area.y + area.height > top;
    });
    const y1 = firstMatch(rows, i => tiles[i * columns].renderArea.y >= bottom);
    if (y0 === y1) continue;

    referenceCount += (x1 - x0) * (y1 - y0);
    if (referenceCount > maxReferences) throw new RangeError('reference limit exceeded');
    spans.push({ element, x0, x1, y0, y1 });
  }

  // Only allocate output lists once the entire scene fits the budget.
  for (const tile of tiles) tile.elements = [];
  for (const { element, x0, x1, y0, y1 } of spans) {
    for (let row = y0; row < y1; row++) {
      for (let column = x0; column < x1; column++) {
        tiles[row * columns + column].elements.push(element);
      }
    }
  }
  return { ...coverage, uniqueElementCount: spans.length, referenceCount };
}
