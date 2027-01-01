import {scenePointAtClientAnchor} from './viewport-roundtrip.mjs';

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function unavailable(reason, details = {}) {
  return {available: false, reason, ...details};
}

function readPoint(value) {
  return value !== null && typeof value === 'object' && finite(value.x) && finite(value.y);
}

/**
 * Calibrate client CSS coordinates against the canvas backing bitmap.
 * `renderedClientPositions` are client coordinates, while pointer locations
 * are always passed to the viewport mapper in client CSS pixels.
 */
export function calibrateCanvasCoordinates({
  measurement,
  currentRevision,
  viewportObservations,
  pointerLocations,
  renderedClientPositions,
} = {}) {
  if (!measurement || typeof measurement !== 'object') return unavailable('invalid-measurement');
  const {revision, rect, bitmap} = measurement;
  if (revision !== currentRevision) return unavailable('stale-measurement', {measuredRevision: revision, currentRevision});
  if (!rect || !bitmap || typeof rect !== 'object' || typeof bitmap !== 'object') {
    return unavailable('invalid-measurement');
  }

  const values = [rect.left, rect.top, rect.width, rect.height, bitmap.width, bitmap.height];
  if (!values.every(finite)) return unavailable('nonfinite-input');
  if (rect.width <= 0 || rect.height <= 0 || bitmap.width <= 0 || bitmap.height <= 0) {
    return unavailable('zero-surface');
  }
  if (!Array.isArray(viewportObservations) || !Array.isArray(pointerLocations) ||
      !Array.isArray(renderedClientPositions) || !viewportObservations.length ||
      !pointerLocations.every(readPoint) || !renderedClientPositions.every(readPoint)) {
    return unavailable('invalid-input');
  }

  const bitmapScale = {x: bitmap.width / rect.width, y: bitmap.height / rect.height};
  if (!finite(bitmapScale.x) || !finite(bitmapScale.y)) return unavailable('nonfinite-intermediate');

  try {
    const scenePoints = viewportObservations.map((viewport) => pointerLocations.map((clientAnchor) =>
      scenePointAtClientAnchor({clientAnchor, editorOffset: {x: rect.left, y: rect.top}, viewport})));
    const bitmapPixels = renderedClientPositions.map((position) => ({
      x: (position.x - rect.left) * bitmapScale.x,
      y: (position.y - rect.top) * bitmapScale.y,
    }));
    if (bitmapPixels.some((pixel) => !finite(pixel.x) || !finite(pixel.y))) {
      return unavailable('nonfinite-intermediate');
    }
    return {available: true, revision, bitmapScale, scenePoints, bitmapPixels};
  } catch (error) {
    if (error instanceof RangeError) return unavailable('nonfinite-intermediate');
    throw error;
  }
}
