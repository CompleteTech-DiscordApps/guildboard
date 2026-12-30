/**
 * Measure the axis-aligned board-space footprint of sampled round strokes.
 *
 * `points` are local-space samples with caller-resolved radii. Translation is
 * applied after rotation around `pivot`. Round caps and round joins are the
 * only supported stroke geometry; each segment is conservatively bounded by
 * the endpoint discs, which is sufficient when the radius tapers linearly
 * between samples. Sampling and width resolution are deliberately external.
 */
export function measureCanvasPathExtents(path) {
  const unsupported = (reason) => ({ supported: false, reason });

  if (!path || typeof path !== 'object' || Array.isArray(path)) {
    return unsupported('invalid-path');
  }
  if (path.type === 'curve') return unsupported('curves-unsupported');
  if (path.type !== 'freehand' && path.type !== 'segment') {
    return unsupported('path-type-unsupported');
  }
  if (path.effects !== undefined && (!Array.isArray(path.effects) || path.effects.length > 0)) {
    return unsupported('effects-unsupported');
  }
  if ((path.cap ?? 'round') !== 'round') return unsupported('cap-unsupported');
  if ((path.join ?? 'round') !== 'round') return unsupported('join-unsupported');
  if (!Array.isArray(path.points) || path.points.length === 0) {
    return unsupported('invalid-points');
  }
  if (path.type === 'segment' && path.points.length !== 2) {
    return unsupported('segment-needs-two-points');
  }
  if (!path.pivot || !path.translation ||
      !Number.isFinite(path.pivot.x) || !Number.isFinite(path.pivot.y) ||
      !Number.isFinite(path.translation.x) || !Number.isFinite(path.translation.y) ||
      !Number.isFinite(path.rotationRadians)) {
    return unsupported('nonfinite-transform');
  }

  const cosine = Math.cos(path.rotationRadians);
  const sine = Math.sin(path.rotationRadians);
  if (!Number.isFinite(cosine) || !Number.isFinite(sine)) {
    return unsupported('nonfinite-transform');
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of path.points) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        !Number.isFinite(point.radius) || point.radius < 0) {
      return unsupported('invalid-sample');
    }

    const localX = point.x - path.pivot.x;
    const localY = point.y - path.pivot.y;
    const x = path.pivot.x + path.translation.x + cosine * localX - sine * localY;
    const y = path.pivot.y + path.translation.y + sine * localX + cosine * localY;
    const left = x - point.radius;
    const right = x + point.radius;
    const top = y - point.radius;
    const bottom = y + point.radius;
    if (![x, y, left, right, top, bottom].every(Number.isFinite)) {
      return unsupported('nonfinite-bounds');
    }
    minX = Math.min(minX, left);
    minY = Math.min(minY, top);
    maxX = Math.max(maxX, right);
    maxY = Math.max(maxY, bottom);
  }

  return {
    supported: true,
    bounds: { minX, minY, maxX, maxY },
    assumptions: {
      cap: 'round',
      join: 'round',
      segmentRadius: 'linear between adjacent samples',
      transformOrder: 'rotate around pivot, then translate',
      radii: 'caller-resolved board-space stroke radii',
    },
  };
}
