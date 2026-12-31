function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number`);
  }
  return value;
}

function positive(value, name) {
  finite(value, name);
  if (value <= 0) throw new RangeError(`${name} must be greater than zero`);
  return value;
}

function sceneRect(value, name) {
  if (value === null || typeof value !== 'object') {
    throw new RangeError(`${name} must contain finite minX, minY, maxX, and maxY values`);
  }
  const minX = finite(value.minX, `${name}.minX`);
  const minY = finite(value.minY, `${name}.minY`);
  const maxX = finite(value.maxX, `${name}.maxX`);
  const maxY = finite(value.maxY, `${name}.maxY`);
  if (maxX < minX || maxY < minY) throw new RangeError(`${name} must not be inverted`);
  return {minX, minY, maxX, maxY};
}

function zeroInsets() {
  return {top: 0, right: 0, bottom: 0, left: 0};
}

function normalizeInsets(value) {
  if (value === undefined) return zeroInsets();
  if (value === null || typeof value !== 'object') throw new RangeError('insets must be an object');
  const result = {};
  for (const side of ['top', 'right', 'bottom', 'left']) {
    result[side] = finite(value[side] ?? 0, `insets.${side}`);
    if (result[side] < 0) throw new RangeError(`insets.${side} must not be negative`);
  }
  return result;
}

function normalizeZoomLimits(value) {
  if (value === null || typeof value !== 'object') {
    throw new RangeError('zoomLimits with min and max is required');
  }
  const min = positive(value.min, 'zoomLimits.min');
  const max = positive(value.max, 'zoomLimits.max');
  if (max < min) throw new RangeError('zoomLimits.max must be at least zoomLimits.min');
  return {min, max};
}

function usableRect(viewport, insets) {
  if (viewport === null || typeof viewport !== 'object') throw new RangeError('viewport must be an object');
  const x = finite(viewport.x ?? 0, 'viewport.x');
  const y = finite(viewport.y ?? 0, 'viewport.y');
  const width = finite(viewport.width, 'viewport.width');
  const height = finite(viewport.height, 'viewport.height');
  if (width <= 0 || height <= 0) return null;
  const left = x + insets.left;
  const top = y + insets.top;
  const innerWidth = width - insets.left - insets.right;
  const innerHeight = height - insets.top - insets.bottom;
  if (![left, top, innerWidth, innerHeight].every(Number.isFinite) || innerWidth <= 0 || innerHeight <= 0) return null;
  return {x: left, y: top, width: innerWidth, height: innerHeight};
}

function resultForUnavailable(status) {
  return {status, camera: null, clamped: false, fits: false};
}

/**
 * Fit selected scene-space bounds into a client-space editor rectangle.
 * Camera scroll follows viewport-roundtrip.mjs: client = editorOffset + (scene + scroll) * zoom.
 * `selection` contains zero-based indices into `sceneBounds`; zoom limits belong to the caller.
 */
export function fitSceneViewport({sceneBounds, selection, viewport, insets, zoomLimits} = {}) {
  if (!Array.isArray(sceneBounds)) throw new RangeError('sceneBounds must be an array');
  const bounds = sceneBounds.map((item, index) => sceneRect(item, `sceneBounds[${index}]`));
  let selected;
  if (selection === undefined) {
    selected = bounds;
  } else {
    if (!Array.isArray(selection)) throw new RangeError('selection must be an array of sceneBounds indices');
    selected = selection.map((index, position) => {
      if (!Number.isInteger(index) || index < 0 || index >= bounds.length) {
        throw new RangeError(`selection[${position}] must be a valid sceneBounds index`);
      }
      return bounds[index];
    });
  }
  if (selected.length === 0) return resultForUnavailable('empty-selection');

  const margin = normalizeInsets(insets);
  const usable = usableRect(viewport, margin);
  if (!usable) return resultForUnavailable('unusable-viewport');
  const limits = normalizeZoomLimits(zoomLimits);

  const scene = {
    minX: Math.min(...selected.map((rect) => rect.minX)),
    minY: Math.min(...selected.map((rect) => rect.minY)),
    maxX: Math.max(...selected.map((rect) => rect.maxX)),
    maxY: Math.max(...selected.map((rect) => rect.maxY)),
  };
  const sceneWidth = scene.maxX - scene.minX;
  const sceneHeight = scene.maxY - scene.minY;
  if (!Number.isFinite(sceneWidth) || !Number.isFinite(sceneHeight)) {
    throw new RangeError('combined scene bounds exceed the finite coordinate range');
  }

  const widthZoom = sceneWidth === 0 ? Infinity : usable.width / sceneWidth;
  const heightZoom = sceneHeight === 0 ? Infinity : usable.height / sceneHeight;
  const fitZoom = Math.min(widthZoom, heightZoom);
  const requestedZoom = fitZoom === Infinity ? limits.max : fitZoom;
  const zoom = Math.min(limits.max, Math.max(limits.min, requestedZoom));
  const clamped = zoom !== requestedZoom;
  const centerX = scene.minX + sceneWidth / 2;
  const centerY = scene.minY + sceneHeight / 2;
  const camera = {
    scrollX: (usable.x + usable.width / 2 - (viewport.x ?? 0)) / zoom - centerX,
    scrollY: (usable.y + usable.height / 2 - (viewport.y ?? 0)) / zoom - centerY,
    zoom,
  };
  if (![camera.scrollX, camera.scrollY, camera.zoom].every(Number.isFinite)) {
    throw new RangeError('computed camera exceeds the finite coordinate range');
  }
  const fits = sceneWidth * zoom <= usable.width * (1 + 1e-12)
    && sceneHeight * zoom <= usable.height * (1 + 1e-12);
  return {status: clamped ? 'clamped' : 'fit', camera, clamped, fits};
}
