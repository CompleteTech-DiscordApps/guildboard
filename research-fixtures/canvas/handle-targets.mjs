const HANDLE_ORDER = Object.freeze(['nw', 'ne', 'se', 'sw', 'n', 'e', 's', 'w']);

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number`);
  }
  return value;
}

function object(value, name) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new RangeError(`${name} must be an object`);
  }
  return value;
}

function coordinatePair(value, name) {
  object(value, name);
  return {
    x: finite(value.x, `${name}.x`),
    y: finite(value.y, `${name}.y`),
  };
}

function rectangle(value, name, {allowZero = true} = {}) {
  object(value, name);
  const x = finite(value.x, `${name}.x`);
  const y = finite(value.y, `${name}.y`);
  const width = finite(value.width, `${name}.width`);
  const height = finite(value.height, `${name}.height`);
  if (width < 0 || height < 0 || (!allowZero && (width === 0 || height === 0))) {
    throw new RangeError(`${name} dimensions must be ${allowZero ? 'nonnegative' : 'positive'}`);
  }
  finite(x + width, `${name}.right`);
  finite(y + height, `${name}.bottom`);
  return {x, y, width, height};
}

function enabledSet(value) {
  if (!Array.isArray(value) && !(value instanceof Set)) {
    throw new RangeError('enabledHandles must be an array or Set');
  }
  const enabled = new Set(value);
  for (const handle of enabled) {
    if (!HANDLE_ORDER.includes(handle)) throw new RangeError(`unknown handle: ${String(handle)}`);
  }
  return enabled;
}

function clientPoint(sceneX, sceneY, editorOffset, viewport) {
  const x = editorOffset.x + (sceneX + viewport.scrollX) * viewport.zoom;
  const y = editorOffset.y + (sceneY + viewport.scrollY) * viewport.zoom;
  return {
    x: finite(x, 'handle client x'),
    y: finite(y, 'handle client y'),
  };
}

/**
 * Return the nearest enabled transform handle hit by a client-space pointer,
 * or null. Box coordinates and rotation are scene-space; rotation is radians
 * around the box center. Viewport mapping follows the fixture convention:
 * client = editorOffset + (scene + scroll) * zoom. Targets are circles whose
 * diameter is targetSizeCss in client CSS pixels. Equal-distance overlaps use
 * the stable order nw, ne, se, sw, n, e, s, w.
 */
export function hitTestTransformHandle(input) {
  object(input, 'input');
  const box = rectangle(input.box, 'box');
  const rotation = finite(input.rotation, 'rotation');
  const editorOffset = coordinatePair(input.editorOffset, 'editorOffset');
  const pointer = coordinatePair(input.pointer, 'pointer');
  const usableViewport = rectangle(input.usableViewport, 'usableViewport');
  const viewport = object(input.viewport, 'viewport');
  const scrollX = finite(viewport.scrollX, 'viewport.scrollX');
  const scrollY = finite(viewport.scrollY, 'viewport.scrollY');
  const zoom = finite(viewport.zoom, 'viewport.zoom');
  if (zoom <= 0) throw new RangeError('viewport.zoom must be greater than zero');
  const targetSizeCss = finite(input.targetSizeCss, 'targetSizeCss');
  if (targetSizeCss <= 0) throw new RangeError('targetSizeCss must be greater than zero');
  const enabled = enabledSet(input.enabledHandles);

  const right = box.x + box.width;
  const bottom = box.y + box.height;
  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;
  const cosine = Math.cos(rotation);
  const sine = Math.sin(rotation);
  const corners = {
    nw: {x: box.x, y: box.y},
    ne: {x: right, y: box.y},
    se: {x: right, y: bottom},
    sw: {x: box.x, y: bottom},
    n: {x: centerX, y: box.y},
    e: {x: right, y: centerY},
    s: {x: centerX, y: bottom},
    w: {x: box.x, y: centerY},
  };
  const withinViewport = pointer.x >= usableViewport.x &&
    pointer.x <= usableViewport.x + usableViewport.width &&
    pointer.y >= usableViewport.y &&
    pointer.y <= usableViewport.y + usableViewport.height;
  if (!withinViewport || enabled.size === 0) return null;

  const radius = targetSizeCss / 2;
  let nearest = null;
  let nearestDistance = Infinity;
  for (const handle of HANDLE_ORDER) {
    if (!enabled.has(handle)) continue;
    const point = corners[handle];
    const dx = point.x - centerX;
    const dy = point.y - centerY;
    const rotatedX = centerX + cosine * dx - sine * dy;
    const rotatedY = centerY + sine * dx + cosine * dy;
    const client = clientPoint(rotatedX, rotatedY, editorOffset, {
      scrollX, scrollY, zoom,
    });
    const distance = Math.hypot(pointer.x - client.x, pointer.y - client.y);
    finite(distance, 'handle distance');
    if (distance <= radius && distance < nearestDistance) {
      nearest = handle;
      nearestDistance = distance;
    }
  }
  return nearest;
}
