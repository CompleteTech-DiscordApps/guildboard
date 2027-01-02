const MAX_ELEMENTS = 256;
const MAX_COORDINATE = 1_000_000;
const MAX_EXTENT = 1_000_000;

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function compareDisplayOrder(left, right) {
  if (left.index < right.index) return -1;
  if (left.index > right.index) return 1;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function clippedRect(element, viewport) {
  const left = Math.max(element.x, viewport.x);
  const top = Math.max(element.y, viewport.y);
  const right = Math.min(element.x + element.width, viewport.x + viewport.width);
  const bottom = Math.min(element.y + element.height, viewport.y + viewport.height);
  return right > left && bottom > top ? {left, top, right, bottom} : null;
}

function unionAreaWithin(target, occluders) {
  const xs = new Set([target.left, target.right]);
  for (const rect of occluders) {
    if (rect.left < target.right && rect.right > target.left &&
        rect.top < target.bottom && rect.bottom > target.top) {
      xs.add(Math.max(target.left, rect.left));
      xs.add(Math.min(target.right, rect.right));
    }
  }
  const edges = [...xs].sort((a, b) => a - b);
  let area = 0;
  for (let i = 0; i + 1 < edges.length; i++) {
    const left = edges[i];
    const right = edges[i + 1];
    if (right <= left) continue;
    const intervals = [];
    for (const rect of occluders) {
      if (rect.left < right && rect.right > left &&
          rect.top < target.bottom && rect.bottom > target.top) {
        intervals.push([Math.max(target.top, rect.top), Math.min(target.bottom, rect.bottom)]);
      }
    }
    intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let covered = 0;
    let start = null;
    let end = null;
    for (const [top, bottom] of intervals) {
      if (start === null) {
        start = top;
        end = bottom;
      } else if (top > end) {
        covered += end - start;
        start = top;
        end = bottom;
      } else {
        end = Math.max(end, bottom);
      }
    }
    if (start !== null) covered += end - start;
    area += (right - left) * covered;
  }
  return area;
}

/**
 * Measure axis-aligned, fully opaque rectangles in a bounded synthetic scene.
 * Display order uses the same index-then-ID ordering as layer-selection.mjs.
 * Rotated or translucent live elements have no guessed visibility measurement.
 */
export function measureSceneLayerOcclusion(scene, viewport = {x: 0, y: 0, width: 10, height: 10}) {
  if (!Array.isArray(scene) || scene.length > MAX_ELEMENTS) {
    throw new RangeError(`scene must be an array of at most ${MAX_ELEMENTS} elements`);
  }
  if (!record(viewport) || ![viewport.x, viewport.y, viewport.width, viewport.height].every(finite) ||
      viewport.width <= 0 || viewport.height <= 0 ||
      Math.abs(viewport.x) > MAX_COORDINATE || Math.abs(viewport.y) > MAX_COORDINATE ||
      viewport.width > MAX_EXTENT || viewport.height > MAX_EXTENT ||
      Math.abs(viewport.x + viewport.width) > MAX_COORDINATE + MAX_EXTENT ||
      Math.abs(viewport.y + viewport.height) > MAX_COORDINATE + MAX_EXTENT) {
    throw new RangeError('viewport must be a finite, positive, bounded rectangle');
  }

  const ids = new Set();
  const elements = scene.map((element) => {
    if (!record(element) || typeof element.id !== 'string' || element.id.length === 0 ||
        typeof element.index !== 'string' || element.index.length === 0 ||
        ![element.x, element.y, element.width, element.height, element.angle, element.opacity].every(finite) ||
        element.width <= 0 || element.height <= 0 || element.width > MAX_EXTENT || element.height > MAX_EXTENT ||
        Math.abs(element.x) > MAX_COORDINATE || Math.abs(element.y) > MAX_COORDINATE ||
        Math.abs(element.x + element.width) > MAX_COORDINATE + MAX_EXTENT ||
        Math.abs(element.y + element.height) > MAX_COORDINATE + MAX_EXTENT ||
        typeof element.isDeleted !== 'boolean') {
      throw new TypeError('each element must have a bounded rectangle, string ID/index, angle, opacity, and deletion flag');
    }
    if (ids.has(element.id)) throw new TypeError('element IDs must be unique');
    ids.add(element.id);
    return element;
  }).sort(compareDisplayOrder);

  const result = [];
  const higherOpaqueRects = [];
  for (let i = elements.length - 1; i >= 0; i--) {
    const element = elements[i];
    if (element.isDeleted) {
      result.push({id: element.id, status: 'deleted', clippedArea: 0, visibleArea: 0});
      continue;
    }

    const clipped = clippedRect(element, viewport);
    if (element.angle !== 0 || element.opacity !== 100) {
      const unsupported = [];
      if (element.angle !== 0) unsupported.push('rotation');
      if (element.opacity !== 100) unsupported.push('transparency');
      result.push({id: element.id, status: 'unsupported', unsupported, clippedArea: clipped ?
        (clipped.right - clipped.left) * (clipped.bottom - clipped.top) : 0, visibleArea: null});
      continue;
    }
    if (!clipped) {
      result.push({id: element.id, status: 'offscreen', clippedArea: 0, visibleArea: 0});
      continue;
    }

    const clippedArea = (clipped.right - clipped.left) * (clipped.bottom - clipped.top);
    const visibleArea = Math.max(0, clippedArea - unionAreaWithin(clipped, higherOpaqueRects));
    const status = visibleArea === 0 ? 'fully-obscured' :
      visibleArea === clippedArea ? 'fully-visible' : 'partially-visible';
    result.push({id: element.id, status, clippedArea, visibleArea});
    higherOpaqueRects.push(clipped);
  }
  return result.reverse();
}
