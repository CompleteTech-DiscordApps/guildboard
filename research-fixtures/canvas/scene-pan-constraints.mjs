const MAX_OBSTRUCTIONS = 64;

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be finite`);
  }
  return value;
}

function rectangle(value, name) {
  if (value === null || typeof value !== 'object') {
    throw new RangeError(`${name} must be a rectangle`);
  }
  const x = finite(value.x, `${name}.x`);
  const y = finite(value.y, `${name}.y`);
  const width = finite(value.width, `${name}.width`);
  const height = finite(value.height, `${name}.height`);
  if (width <= 0 || height <= 0 || !Number.isFinite(x + width) || !Number.isFinite(y + height)) {
    throw new RangeError(`${name} must have positive finite dimensions and endpoints`);
  }
  return {x, y, width, height};
}

function overlaps(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width &&
    a.y < b.y + b.height && b.y < a.y + a.height;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function fallback(reason, zoom) {
  return {
    status: 'fallback',
    reason,
    scrollDelta: {x: 0, y: 0},
    clientTranslation: {x: 0, y: 0},
    zoom,
  };
}

/**
 * Propose the smallest viewport pan that puts the measured target wholly in
 * the usable client-space viewport without intersecting a measured control.
 * The returned scrollDelta is in scene units; zoom and object geometry stay
 * unchanged. Rectangle edges may touch without counting as overlap.
 */
export function proposeScenePan({targetBounds, usableViewport, obstructions, zoom} = {}) {
  const target = rectangle(targetBounds, 'targetBounds');
  const viewport = rectangle(usableViewport, 'usableViewport');
  finite(zoom, 'zoom');
  if (zoom <= 0) throw new RangeError('zoom must be greater than zero');
  if (!Array.isArray(obstructions) || obstructions.length > MAX_OBSTRUCTIONS) {
    throw new RangeError(`obstructions must be an array of at most ${MAX_OBSTRUCTIONS} rectangles`);
  }
  const obstacles = obstructions.map((item, index) => rectangle(item, `obstructions[${index}]`));

  const minX = viewport.x;
  const minY = viewport.y;
  const maxX = viewport.x + viewport.width - target.width;
  const maxY = viewport.y + viewport.height - target.height;
  if (maxX < minX || maxY < minY) return fallback('target-does-not-fit', zoom);

  const xPositions = new Set([clamp(target.x, minX, maxX), minX, maxX]);
  const yPositions = new Set([clamp(target.y, minY, maxY), minY, maxY]);
  for (const obstacle of obstacles) {
    xPositions.add(clamp(obstacle.x - target.width, minX, maxX));
    xPositions.add(clamp(obstacle.x + obstacle.width, minX, maxX));
    yPositions.add(clamp(obstacle.y - target.height, minY, maxY));
    yPositions.add(clamp(obstacle.y + obstacle.height, minY, maxY));
  }

  let best = null;
  for (const x of xPositions) {
    for (const y of yPositions) {
      const placed = {x, y, width: target.width, height: target.height};
      if (obstacles.some(obstacle => overlaps(placed, obstacle))) continue;
      const dx = x - target.x;
      const dy = y - target.y;
      const distance = Math.hypot(dx, dy);
      if (!Number.isFinite(distance)) throw new RangeError('pan distance must be finite');
      if (best === null || distance < best.distance ||
        (distance === best.distance && (x < best.x || (x === best.x && y < best.y)))) {
        best = {x, y, dx, dy, distance};
      }
    }
  }
  if (best === null) return fallback('no-unobstructed-placement', zoom);

  const scrollDelta = {x: best.dx / zoom, y: best.dy / zoom};
  if (!Number.isFinite(scrollDelta.x) || !Number.isFinite(scrollDelta.y)) {
    throw new RangeError('scene displacement must be finite');
  }
  return {
    status: 'placed',
    reason: null,
    scrollDelta,
    clientTranslation: {x: best.dx, y: best.dy},
    zoom,
  };
}
