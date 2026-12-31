const MAX_TILES = 256;
const MAX_REGIONS = 4096;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validLogicalRect(rect) {
  return record(rect) && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) &&
    rect.width > 0 && rect.height > 0 &&
    Number.isFinite(rect.x + rect.width) && Number.isFinite(rect.y + rect.height);
}

function validPixelRect(rect) {
  return record(rect) && [rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger) &&
    rect.width > 0 && rect.height > 0 &&
    Number.isSafeInteger(rect.x + rect.width) && Number.isSafeInteger(rect.y + rect.height);
}

function projected(value, scale, name) {
  const pixel = Math.round(value * scale);
  if (!Number.isSafeInteger(pixel)) throw new RangeError(`${name} exceeds safe pixel coordinates`);
  return pixel;
}

function intersect(left, right) {
  const x = Math.max(left.x, right.x);
  const y = Math.max(left.y, right.y);
  const r = Math.min(left.x + left.width, right.x + right.width);
  const b = Math.min(left.y + left.height, right.y + right.height);
  return r > x && b > y ? { x, y, width: r - x, height: b - y } : null;
}

function uniqueSorted(values) {
  return [...new Set(values)].sort((left, right) => left - right);
}

function contains(rect, x, y) {
  return rect !== null && x >= rect.x && x < rect.x + rect.width &&
    y >= rect.y && y < rect.y + rect.height;
}

function mergeRows(regions) {
  const rows = [];
  for (const region of regions) {
    const previous = rows.at(-1);
    if (previous && previous.kind === region.kind && previous.delta === region.delta &&
        previous.x === region.x && previous.width === region.width &&
        previous.y + previous.height === region.y) {
      previous.height += region.height;
      previous.area += region.area;
    } else {
      rows.push({ ...region });
    }
  }
  return rows;
}

/** Audit observed physical backing rectangles against a common projected tile grid. */
export function auditScenePixelSeams(input) {
  if (!record(input)) throw new TypeError('audit input must be an object');
  const { tiles, scale, viewportClip } = input;
  if (!Number.isFinite(scale) || scale <= 0) throw new RangeError('scale must be finite and positive');
  if (!validLogicalRect(viewportClip)) throw new TypeError('viewportClip must be a finite positive rectangle');
  if (!Array.isArray(tiles) || tiles.length === 0 || tiles.length > MAX_TILES) {
    throw new RangeError(`tiles must contain between 1 and ${MAX_TILES} observations`);
  }

  const expected = [];
  const actual = [];
  const previewTiles = [];
  const clipLeft = projected(viewportClip.x, scale, 'viewport left edge');
  const clipTop = projected(viewportClip.y, scale, 'viewport top edge');
  const clipRight = projected(viewportClip.x + viewportClip.width, scale, 'viewport right edge');
  const clipBottom = projected(viewportClip.y + viewportClip.height, scale, 'viewport bottom edge');
  const pixelClip = clipRight > clipLeft && clipBottom > clipTop
    ? { x: clipLeft, y: clipTop, width: clipRight - clipLeft, height: clipBottom - clipTop }
    : null;
  const ids = new Set();
  for (let index = 0; index < tiles.length; index += 1) {
    const tile = tiles[index];
    if (!record(tile) || typeof tile.id !== 'string' || tile.id.length === 0 || ids.has(tile.id)) {
      throw new TypeError(`tile ${index} needs a unique nonempty id`);
    }
    ids.add(tile.id);
    if (!validLogicalRect(tile.logicalBounds)) {
      throw new TypeError(`tile ${tile.id} logicalBounds must be a finite positive rectangle`);
    }
    if (!validPixelRect(tile.backingRect)) {
      throw new TypeError(`tile ${tile.id} backingRect must use safe integer pixel coordinates`);
    }

    const clipped = intersect(tile.logicalBounds, viewportClip);
    let expectedRect = null;
    if (clipped) {
      const left = projected(clipped.x, scale, `tile ${tile.id} left edge`);
      const top = projected(clipped.y, scale, `tile ${tile.id} top edge`);
      const right = projected(clipped.x + clipped.width, scale, `tile ${tile.id} right edge`);
      const bottom = projected(clipped.y + clipped.height, scale, `tile ${tile.id} bottom edge`);
      if (right > left && bottom > top) expectedRect = { x: left, y: top, width: right - left, height: bottom - top };
    }
    expected.push(expectedRect);
    const visibleActual = pixelClip === null ? null : intersect(tile.backingRect, pixelClip);
    actual.push(visibleActual);
    previewTiles.push({
      id: tile.id,
      expectedBackingRect: expectedRect === null ? null : { ...expectedRect },
      actualBackingRect: { ...tile.backingRect },
      visibleBackingRect: visibleActual === null ? null : { ...visibleActual },
    });
  }

  const rects = [...expected.filter(Boolean), ...actual.filter(Boolean)];
  const xs = uniqueSorted(rects.flatMap((rect) => [rect.x, rect.x + rect.width]));
  const ys = uniqueSorted(rects.flatMap((rect) => [rect.y, rect.y + rect.height]));
  const cells = (xs.length - 1) * (ys.length - 1);
  if (!Number.isSafeInteger(cells) || cells > 65536) throw new RangeError('projected seam grid limit exceeded');
  const rawRegions = [];
  for (let yi = 0; yi + 1 < ys.length; yi += 1) {
    const y = ys[yi];
    const height = ys[yi + 1] - y;
    const rowRegions = [];
    for (let xi = 0; xi + 1 < xs.length; xi += 1) {
      const x = xs[xi];
      const width = xs[xi + 1] - x;
      const sampleX = x + width / 2;
      const sampleY = y + height / 2;
      let wanted = 0;
      let observed = 0;
      for (const rect of expected) if (contains(rect, sampleX, sampleY)) wanted += 1;
      for (const rect of actual) if (contains(rect, sampleX, sampleY)) observed += 1;
      if (wanted === observed) continue;
      const gap = wanted > observed;
      const area = width * height * Math.abs(wanted - observed);
      if (!Number.isSafeInteger(area)) throw new RangeError('seam area exceeds safe integer precision');
      rowRegions.push({
        kind: gap ? 'gap' : 'duplicate',
        delta: Math.abs(wanted - observed),
        x,
        y,
        width,
        height,
        area,
      });
    }
    rawRegions.push(...mergeRows(rowRegions));
    if (rawRegions.length > MAX_REGIONS) throw new RangeError('seam region limit exceeded');
  }

  const regions = mergeRows(rawRegions).map((region) => ({ ...region }));
  const gapArea = regions.reduce((sum, region) => sum + (region.kind === 'gap' ? region.area : 0), 0);
  const duplicateArea = regions.reduce((sum, region) => sum + (region.kind === 'duplicate' ? region.area : 0), 0);
  if (!Number.isSafeInteger(gapArea) || !Number.isSafeInteger(duplicateArea)) {
    throw new RangeError('seam area exceeds safe integer precision');
  }

  return {
    scale,
    summary: { gapArea, duplicateArea, affectedRegionCount: regions.length, clean: regions.length === 0 },
    regions,
    preview: { viewportClip: { ...viewportClip }, tiles: previewTiles },
  };
}
