function backingSize(view, deviceScale) {
  if (!view || typeof view !== 'object' || Array.isArray(view)) return null;
  const { width, height } = view;
  if (!Number.isFinite(width) || width < 0 || !Number.isFinite(height) || height < 0) return null;

  // Match the upward rounding of scene-render-resolution.mjs.
  const w = width === 0 ? 0 : Math.ceil(width * deviceScale);
  const h = height === 0 ? 0 : Math.ceil(height * deviceScale);
  if (![w, h, w * h].every(Number.isSafeInteger) ||
      (width > 0 && w === 0) || (height > 0 && h === 0)) return null;
  return { width: w, height: h };
}

function pixelShift(before, after, scale) {
  if (!Number.isFinite(before) || !Number.isFinite(after)) return null;
  const delta = after - before;
  const shift = delta * scale;
  // A rounded difference can look integral. Require the shift to recover
  // the original delta and both observed scroll positions.
  if (!Number.isSafeInteger(shift) || shift / scale !== delta ||
      before + delta !== after || after - delta !== before) return null;
  return shift;
}

/**
 * Estimate a pan between synthetic { width, height, scrollX, scrollY, zoom }
 * observations. Sizes are CSS pixels. As in viewport-roundtrip.mjs, increasing
 * scene-space scroll moves content right/down. deviceScale applies to both
 * frames unless previousDeviceScale is supplied. Pass null for previous when
 * its complete backing is unavailable. Only an explicit sceneUnchanged: true
 * permits copying.
 *
 * Rectangles are half-open device pixels local to their respective frames.
 * A null source and destination mean the whole current frame needs paint.
 * No pixels are retained or drawn.
 */
export function estimateViewportScrollReuse(input) {
  const { previous, current, deviceScale, previousDeviceScale = deviceScale } = input;
  if (!Number.isFinite(deviceScale) || deviceScale <= 0) {
    throw new RangeError('deviceScale must be finite and positive');
  }
  const frame = backingSize(current, deviceScale);
  if (!frame) throw new RangeError('unsafe destination dimensions or pixel count');

  const total = frame.width * frame.height;
  const fullPaint = () => ({
    source: null,
    destination: null,
    exposed: total === 0 ? [] : [{ x: 0, y: 0, ...frame }],
    copiedPixels: 0,
    exposedPixels: total,
  });
  if (!total || !Object.hasOwn(input, 'sceneUnchanged') || input.sceneUnchanged !== true ||
      previousDeviceScale !== deviceScale) return fullPaint();

  const prior = backingSize(previous, deviceScale);
  if (!prior || !prior.width || !prior.height || previous.zoom !== current.zoom ||
      !Number.isFinite(current.zoom) || current.zoom <= 0) return fullPaint();

  const scale = current.zoom * deviceScale;
  if (!Number.isFinite(scale) || scale <= 0) return fullPaint();
  const dx = pixelShift(previous.scrollX, current.scrollX, scale);
  const dy = pixelShift(previous.scrollY, current.scrollY, scale);
  if (dx === null || dy === null) return fullPaint();

  // Clip in each local frame before adding extents so even a large translation
  // never needs an out-of-bounds right or bottom coordinate.
  const sx = Math.max(0, -dx);
  const sy = Math.max(0, -dy);
  const x = Math.max(0, dx);
  const y = Math.max(0, dy);
  const width = Math.min(prior.width - sx, frame.width - x);
  const height = Math.min(prior.height - sy, frame.height - y);
  if (width <= 0 || height <= 0) return fullPaint();

  // Full-width rows own the corners. The side strips span only copied rows.
  const right = x + width;
  const bottom = y + height;
  const exposed = [];
  if (y > 0) exposed.push({ x: 0, y: 0, width: frame.width, height: y });
  if (bottom < frame.height) {
    exposed.push({ x: 0, y: bottom, width: frame.width, height: frame.height - bottom });
  }
  if (x > 0) exposed.push({ x: 0, y, width: x, height });
  if (right < frame.width) exposed.push({ x: right, y, width: frame.width - right, height });

  const copiedPixels = width * height;
  return {
    source: { x: sx, y: sy, width, height },
    destination: { x, y, width, height },
    exposed,
    copiedPixels,
    exposedPixels: total - copiedPixels,
  };
}
