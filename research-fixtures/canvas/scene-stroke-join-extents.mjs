const MAX_POINTS = 2048;
const MAX_COORDINATE = 1_000_000;
const MAX_WIDTH = 1_000_000;
const MAX_MITER_LIMIT = 1_000_000;

/**
 * Estimate the axis-aligned paint bounds for an open, constant-width polyline
 * with flat ends. This synthetic geometry fixture isolates join contribution;
 * it does not model caps, pressure, a renderer, or persisted scene data.
 *
 * `join` is one of `miter`, `bevel`, or `round`. A miter whose length/radius
 * ratio exceeds `miterLimit` uses a bevel. Bounds include the segment bodies
 * and join patches. `naiveBounds` is the centerline bounds padded by half the
 * width, and `excess` reports any outward difference from that padding.
 */
export function estimateStrokeJoinExtents(points, { width, join, miterLimit } = {}) {
  const indeterminate = reason => ({ status: 'indeterminate', reason });
  if (!Array.isArray(points) || points.length < 2 || points.length > MAX_POINTS) {
    return indeterminate('invalid-path');
  }
  if (!Number.isFinite(width) || width <= 0 || width > MAX_WIDTH ||
      !['miter', 'bevel', 'round'].includes(join) ||
      !Number.isFinite(miterLimit) || miterLimit < 1 || miterLimit > MAX_MITER_LIMIT) {
    return indeterminate('invalid-options');
  }

  const path = [];
  for (const point of points) {
    if (!point || typeof point !== 'object' || Array.isArray(point) ||
        !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        Math.abs(point.x) > MAX_COORDINATE || Math.abs(point.y) > MAX_COORDINATE) {
      return indeterminate('invalid-path');
    }
    const last = path.at(-1);
    if (!last || last.x !== point.x || last.y !== point.y) path.push({ x: point.x, y: point.y });
  }
  if (path.length < 2) return indeterminate('degenerate-path');

  const radius = width / 2;
  const bounds = emptyBounds();
  const centerline = emptyBounds();
  for (const point of path) include(centerline, point);
  for (let i = 0; i < path.length - 1; i += 1) {
    const a = path[i];
    const b = path[i + 1];
    const delta = { x: b.x - a.x, y: b.y - a.y };
    const length = Math.hypot(delta.x, delta.y);
    if (!Number.isFinite(length) || length === 0) return indeterminate('invalid-segment');
    const normal = { x: -delta.y / length * radius, y: delta.x / length * radius };
    include(bounds, { x: a.x + normal.x, y: a.y + normal.y });
    include(bounds, { x: a.x - normal.x, y: a.y - normal.y });
    include(bounds, { x: b.x + normal.x, y: b.y + normal.y });
    include(bounds, { x: b.x - normal.x, y: b.y - normal.y });
  }

  const joins = [];
  for (let i = 1; i < path.length - 1; i += 1) {
    const vertex = path[i];
    const before = unit({ x: vertex.x - path[i - 1].x, y: vertex.y - path[i - 1].y });
    const after = unit({ x: path[i + 1].x - vertex.x, y: path[i + 1].y - vertex.y });
    const cross = before.x * after.y - before.y * after.x;
    const dot = Math.max(-1, Math.min(1, before.x * after.x + before.y * after.y));
    if (!Number.isFinite(cross) || !Number.isFinite(dot)) return indeterminate('nonfinite-join');
    if (cross === 0 && dot > 0) {
      joins.push({ vertexIndex: i, miterRatio: 1, effectiveJoin: 'straight' });
      continue;
    }

    const denominator = 1 + dot;
    const miterRatio = denominator <= 0 ? Infinity : Math.sqrt(2 / denominator);
    const effectiveJoin = join === 'miter' && miterRatio <= miterLimit ? 'miter' :
      join === 'round' ? 'round' : 'bevel';
    joins.push({ vertexIndex: i, miterRatio, effectiveJoin });

    if (effectiveJoin === 'miter' && cross !== 0) {
      const side = cross > 0 ? -1 : 1;
      const n1 = { x: side * -before.y, y: side * before.x };
      const n2 = { x: side * -after.y, y: side * after.x };
      include(bounds, {
        x: vertex.x + radius * (n1.x + n2.x) / denominator,
        y: vertex.y + radius * (n1.y + n2.y) / denominator,
      });
    } else if (effectiveJoin === 'round') {
      includeRoundArc(bounds, vertex, before, after, radius, cross);
    }
  }

  const naiveBounds = {
    left: centerline.left - radius,
    top: centerline.top - radius,
    right: centerline.right + radius,
    bottom: centerline.bottom + radius,
  };
  if (![...Object.values(bounds), ...Object.values(naiveBounds)].every(Number.isFinite)) {
    return indeterminate('nonfinite-bounds');
  }
  return {
    status: 'ok',
    requestedJoin: join,
    width,
    miterLimit,
    bounds,
    naiveBounds,
    excess: {
      left: Math.max(0, naiveBounds.left - bounds.left),
      top: Math.max(0, naiveBounds.top - bounds.top),
      right: Math.max(0, bounds.right - naiveBounds.right),
      bottom: Math.max(0, bounds.bottom - naiveBounds.bottom),
    },
    joins,
  };
}

function unit(vector) {
  const length = Math.hypot(vector.x, vector.y);
  return { x: vector.x / length, y: vector.y / length };
}

function emptyBounds() {
  return { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
}

function include(bounds, point) {
  bounds.left = Math.min(bounds.left, point.x);
  bounds.top = Math.min(bounds.top, point.y);
  bounds.right = Math.max(bounds.right, point.x);
  bounds.bottom = Math.max(bounds.bottom, point.y);
}

function includeRoundArc(bounds, center, before, after, radius, cross) {
  const side = cross >= 0 ? -1 : 1;
  const start = Math.atan2(side * before.x, side * -before.y);
  const end = Math.atan2(side * after.x, side * -after.y);
  const direction = cross < 0 ? -1 : 1;
  let sweep = end - start;
  if (direction > 0) while (sweep < 0) sweep += 2 * Math.PI;
  else while (sweep > 0) sweep -= 2 * Math.PI;
  if (cross === 0) sweep = Math.PI;

  const add = angle => include(bounds, {
    x: center.x + radius * Math.cos(angle),
    y: center.y + radius * Math.sin(angle),
  });
  add(start);
  add(start + sweep);
  for (const angle of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
    let delta = angle - start;
    if (direction > 0) while (delta < 0) delta += 2 * Math.PI;
    else while (delta > 0) delta -= 2 * Math.PI;
    if (Math.abs(delta) <= Math.abs(sweep)) add(angle);
  }
}
