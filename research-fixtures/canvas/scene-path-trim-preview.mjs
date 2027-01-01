const POINT_LIMIT = 100;
const refuse = (reason) => ({ supported: false, reason });
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const finitePoint = (point) => isRecord(point) && Number.isFinite(point.x) && Number.isFinite(point.y);

// Each cut walks the original edges. An exact cut advances through any repeated
// vertices at the boundary, but an untouched end keeps its original points.
function locateCut(edges, distance, step) {
  let edge = step === 1 ? 0 : edges.length - 1;
  if (distance === 0) return { edge, fraction: 0 };

  // Compare cumulative lengths instead of repeatedly subtracting diagonals.
  // Rotation preserves lengths, but rounding can give the same corner two
  // slightly different distances. Honor exact cuts in either coordinate frame.
  let walked = 0;
  let localWalked = 0;
  while (edge >= 0 && edge < edges.length) {
    const { length, localLength } = edges[edge];
    const next = walked + length;
    localWalked += localLength;
    if (distance === localWalked) distance = next;
    if (distance < next) return { edge, fraction: (distance - walked) / length };
    walked = next;
    edge += step;
  }
  return null;
}

function interpolate(from, to, fraction) {
  if (fraction === 0) return from;
  return {
    x: from.x + (to.x - from.x) * fraction,
    y: from.y + (to.y - from.y) * fraction,
  };
}

// Undo the rotation relative to the old pivot. The center of the surviving
// local bounds, rotated back into the scene, is the new pivot (as in path-anchors).
function rebase(element, vertices, cx, cy, c, s) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const points = vertices.map(({ x, y }) => {
    const dx = x - cx;
    const dy = y - cy;
    const localX = c * dx + s * dy;
    const localY = c * dy - s * dx;
    minX = Math.min(minX, localX);
    minY = Math.min(minY, localY);
    maxX = Math.max(maxX, localX);
    maxY = Math.max(maxY, localY);
    return { x: localX, y: localY };
  });

  const width = maxX - minX;
  const height = maxY - minY;
  const midX = minX + width / 2;
  const midY = minY + height / 2;
  const x = cx + c * midX - s * midY - width / 2;
  const y = cy + s * midX + c * midY - height / 2;
  if (![x, y, width, height].every(Number.isFinite) || (width === 0 && height === 0)) {
    return refuse('invalid-geometry');
  }
  for (const point of points) {
    point.x -= minX;
    point.y -= minY;
  }
  Object.assign(element, { x, y, width, height, points });
  return { supported: true, element };
}

/**
 * Preview a line or arrow shortened by two nonnegative scene distances.
 * The point budget may be lowered from 100. No edit is applied to the source.
 */
export function previewScenePathTrim(element, startDistance, endDistance, options = {}) {
  if (!isRecord(options)) return refuse('invalid-options');
  const { maxPoints = POINT_LIMIT } = options;
  if (!Number.isSafeInteger(maxPoints) || maxPoints < 2) return refuse('invalid-point-limit');
  if (!isRecord(element)) return refuse('invalid-geometry');
  if (element.type !== 'line' && element.type !== 'arrow') return refuse('path-type-unsupported');
  if (element.startBinding != null || element.endBinding != null) return refuse('bindings-unsupported');
  if (!Number.isFinite(startDistance) || startDistance < 0 ||
      !Number.isFinite(endDistance) || endDistance < 0) return refuse('invalid-trim-distance');

  const { points, x, y, width, height, angle } = element;
  if (!Array.isArray(points)) return refuse('invalid-geometry');
  if (points.length < 2) return refuse('too-few-points');
  if (points.length > Math.min(POINT_LIMIT, maxPoints)) return refuse('point-limit-exceeded');
  if (![x, y, width, height, angle].every(Number.isFinite) || width < 0 || height < 0) {
    return refuse('invalid-geometry');
  }

  const cx = x + width / 2;
  const cy = y + height / 2;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const vertices = [];
  const edges = [];
  let total = 0;
  let localTotal = 0;
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    if (!finitePoint(point)) return refuse('invalid-geometry');
    const dx = x + point.x - cx;
    const dy = y + point.y - cy;
    const vertex = { x: cx + c * dx - s * dy, y: cy + s * dx + c * dy };
    if (!finitePoint(vertex)) return refuse('invalid-geometry');
    vertices.push(vertex);
    if (i > 0) {
      const previous = vertices[i - 1];
      const length = Math.hypot(vertex.x - previous.x, vertex.y - previous.y);
      const localLength = Math.hypot(point.x - points[i - 1].x, point.y - points[i - 1].y);
      if (length === 0 && localLength > 0) return refuse('invalid-geometry');
      edges.push({ length, localLength });
      total += length;
      localTotal += localLength;
    }
  }
  if (!Number.isFinite(total) || !Number.isFinite(localTotal)) return refuse('invalid-geometry');
  if (total === 0) return refuse('degenerate-path');
  if (startDistance + endDistance >= Math.min(total, localTotal)) return refuse('trim-consumes-path');

  const start = locateCut(edges, startDistance, 1);
  const end = locateCut(edges, endDistance, -1);
  if (!start || !end || start.edge > end.edge ||
      (start.edge === end.edge && start.fraction + end.fraction >= 1)) {
    return refuse('trim-consumes-path');
  }

  let detached;
  try {
    detached = structuredClone(element);
  } catch {
    return refuse('invalid-geometry');
  }
  if (startDistance === 0 && endDistance === 0) return { supported: true, element: detached };

  const first = start.edge;
  const last = end.edge + 1;
  const kept = vertices.slice(first, last + 1);
  kept[0] = interpolate(vertices[first], vertices[first + 1], start.fraction);
  kept[kept.length - 1] = interpolate(vertices[last], vertices[last - 1], end.fraction);
  return rebase(detached, kept, cx, cy, c, s);
}
