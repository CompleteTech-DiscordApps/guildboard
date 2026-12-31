const DEFAULT_MAX_TILES = 4096;

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isSafePositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;
const isSafeNonnegativeInteger = (value) => Number.isSafeInteger(value) && value >= 0;

/** Plan half-open destination crops and bleed-expanded raster render areas. */
export function planRenderTileCoverage(viewport, options = {}) {
  if (!isRecord(viewport) ||
      ![viewport.x, viewport.y, viewport.width, viewport.height].every(Number.isFinite) ||
      viewport.width <= 0 || viewport.height <= 0 ||
      !Number.isFinite(viewport.x + viewport.width) ||
      !Number.isFinite(viewport.y + viewport.height)) {
    throw new TypeError('viewport must have finite coordinates and positive dimensions');
  }
  if (!isRecord(options)) throw new TypeError('tile options must be an object');

  const { zoom, deviceScale, tileSize, bleed, maxTiles = DEFAULT_MAX_TILES } = options;
  if (!Number.isFinite(zoom) || zoom <= 0) throw new RangeError('zoom must be finite and positive');
  if (!Number.isFinite(deviceScale) || deviceScale <= 0) {
    throw new RangeError('device scale must be finite and positive');
  }
  if (!isSafePositiveInteger(tileSize)) {
    throw new RangeError('tile size must be a positive safe integer');
  }
  if (!isSafeNonnegativeInteger(bleed)) {
    throw new RangeError('bleed must be a nonnegative safe integer');
  }
  if (!isSafePositiveInteger(maxTiles)) {
    throw new RangeError('tile count limit must be a positive safe integer');
  }

  const scale = zoom * deviceScale;
  if (!Number.isFinite(scale) || scale <= 0) throw new RangeError('combined scale is unsafe');

  const left = Math.floor(viewport.x * scale);
  const top = Math.floor(viewport.y * scale);
  let right = Math.ceil((viewport.x + viewport.width) * scale);
  let bottom = Math.ceil((viewport.y + viewport.height) * scale);
  if (![left, top, right, bottom].every(Number.isSafeInteger)) {
    throw new RangeError('pixel dimensions are unsafe');
  }
  if (right <= left) right = left + 1;
  if (bottom <= top) bottom = top + 1;

  const width = right - left;
  const height = bottom - top;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 ||
      !Number.isSafeInteger(left - bleed) || !Number.isSafeInteger(top - bleed) ||
      !Number.isSafeInteger(right + bleed) || !Number.isSafeInteger(bottom + bleed)) {
    throw new RangeError('pixel dimensions are unsafe');
  }

  const columns = Math.ceil(width / tileSize);
  const rows = Math.ceil(height / tileSize);
  const tileCount = columns * rows;
  if (!Number.isSafeInteger(tileCount) || tileCount > maxTiles) {
    throw new RangeError('tile count limit exceeded');
  }
  const maxRenderWidth = Math.min(tileSize, width) + 2 * bleed;
  const maxRenderHeight = Math.min(tileSize, height) + 2 * bleed;
  if (!Number.isSafeInteger(maxRenderWidth) || !Number.isSafeInteger(maxRenderHeight)) {
    throw new RangeError('expanded render dimensions are unsafe');
  }

  const tiles = [];
  for (let row = 0; row < rows; row += 1) {
    const y = top + row * tileSize;
    const cropHeight = Math.min(tileSize, bottom - y);
    for (let column = 0; column < columns; column += 1) {
      const x = left + column * tileSize;
      const cropWidth = Math.min(tileSize, right - x);
      tiles.push({
        row,
        column,
        destinationCrop: { x, y, width: cropWidth, height: cropHeight },
        renderArea: {
          x: x - bleed,
          y: y - bleed,
          width: cropWidth + 2 * bleed,
          height: cropHeight + 2 * bleed,
        },
      });
    }
  }

  return {
    scale,
    pixelOrigin: { x: left, y: top },
    pixelBounds: { x: left, y: top, width, height },
    tiles,
  };
}
