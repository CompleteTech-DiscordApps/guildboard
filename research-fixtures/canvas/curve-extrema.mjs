const MAX_SEGMENTS = 10_000;

const unsupported = (reason) => ({ supported: false, reason });

function finitePoint(point) {
  return Boolean(point) && Number.isFinite(point.x) && Number.isFinite(point.y);
}

function transformPoint(point, pivot, translation, cosine, sine) {
  const localX = point.x - pivot.x;
  const localY = point.y - pivot.y;
  const x = pivot.x + translation.x + cosine * localX - sine * localY;
  const y = pivot.y + translation.y + sine * localX + cosine * localY;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function cubicDerivativeRoots(p0, p1, p2, p3) {
  let a = -p0 + 3 * p1 - 3 * p2 + p3;
  let b = 2 * (p0 - 2 * p1 + p2);
  let c = p1 - p0;
  if (![a, b, c].every(Number.isFinite)) return null;
  const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c));
  if (scale === 0) return [];
  a /= scale;
  b /= scale;
  c /= scale;

  if (a === 0) return b === 0 ? [] : [-c / b];
  const discriminant = b * b - 4 * a * c;
  if (!Number.isFinite(discriminant)) return null;
  if (discriminant < 0) return [];
  const root = Math.sqrt(discriminant);
  const q = -0.5 * (b + (b < 0 ? -root : root));
  if (q === 0) return [-b / (2 * a)];
  return [q / a, c / q];
}

function evaluateCoordinate(values, t) {
  const work = [...values];
  for (let level = work.length - 1; level > 0; level--) {
    for (let i = 0; i < level; i++) {
      work[i] += (work[i + 1] - work[i]) * t;
    }
  }
  return work[0];
}

function interiorRoots(values) {
  if (values.length === 3) {
    const [p0, p1, p2] = values;
    const a = p0 - 2 * p1 + p2;
    const b = p1 - p0;
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    if (a === 0) return [];
    return [-b / a];
  }
  if (values.length === 4) return cubicDerivativeRoots(...values);
  return [];
}

/**
 * Return the conservative board-space bounds for quadratic and cubic Beziers.
 * Each segment has a `points` array containing 3 (quadratic) or 4 (cubic)
 * local-space control points. A two-point segment is treated as a line.
 */
export function measureBezierExtents(path) {
  if (!path || typeof path !== 'object' || Array.isArray(path)) return unsupported('invalid-path');
  if (!Array.isArray(path.segments) || path.segments.length === 0) return unsupported('invalid-segments');
  if (path.segments.length > MAX_SEGMENTS) return unsupported('too-many-segments');
  if (!Number.isFinite(path.radius) || path.radius < 0) return unsupported('invalid-radius');
  if (!finitePoint(path.pivot) || !finitePoint(path.translation) ||
      !Number.isFinite(path.rotationRadians)) return unsupported('nonfinite-transform');

  const cosine = Math.cos(path.rotationRadians);
  const sine = Math.sin(path.rotationRadians);
  if (!Number.isFinite(cosine) || !Number.isFinite(sine)) return unsupported('nonfinite-transform');

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let magnitude = Math.max(1, path.radius);
  for (const segment of path.segments) {
    if (!segment || !Array.isArray(segment.points) ||
        ![2, 3, 4].includes(segment.points.length)) return unsupported('invalid-segment');
    if (!segment.points.every(finitePoint)) return unsupported('invalid-control-point');
    const points = segment.points.map((point) =>
      transformPoint(point, path.pivot, path.translation, cosine, sine));
    if (points.some((point) => point === null)) return unsupported('nonfinite-calculation');

    for (const axis of ['x', 'y']) {
      const values = points.map((point) => point[axis]);
      const candidates = [0, 1];
      const roots = interiorRoots(values);
      if (roots === null) return unsupported('nonfinite-calculation');
      for (const t of roots) {
        if (!Number.isFinite(t)) return unsupported('nonfinite-calculation');
        if (t > 0 && t < 1) candidates.push(t);
      }
      for (const t of candidates) {
        const value = evaluateCoordinate(values, t);
        if (!Number.isFinite(value)) return unsupported('nonfinite-calculation');
        magnitude = Math.max(magnitude, Math.abs(value));
        if (axis === 'x') {
          minX = Math.min(minX, value);
          maxX = Math.max(maxX, value);
        } else {
          minY = Math.min(minY, value);
          maxY = Math.max(maxY, value);
        }
      }
    }
  }

  const padding = 64 * Number.EPSILON * magnitude;
  minX -= path.radius + padding;
  minY -= path.radius + padding;
  maxX += path.radius + padding;
  maxY += path.radius + padding;
  if (![minX, minY, maxX, maxY].every(Number.isFinite)) return unsupported('nonfinite-calculation');

  return { supported: true, bounds: { minX, minY, maxX, maxY } };
}
