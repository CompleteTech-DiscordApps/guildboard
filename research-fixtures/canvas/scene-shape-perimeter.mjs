/**
 * Find the nearest point on a rotated, axis-aligned-in-local-space outline.
 * Shapes use an origin at their unrotated top-left corner; returned local
 * coordinates are relative to the shape center. Rotation is radians, applied
 * around that center. Ellipses use a bounded angular search and may explicitly
 * return indeterminate when their eccentricity or numerical scale is unsafe.
 */
export function nearestSceneShapePerimeter(shape, scenePoint) {
  const unsupported = (reason) => ({ supported: false, reason });
  if (!shape || typeof shape !== 'object' || Array.isArray(shape)) {
    return unsupported('invalid-shape');
  }
  if (!scenePoint || typeof scenePoint !== 'object' || Array.isArray(scenePoint) ||
      !Number.isFinite(scenePoint.x) || !Number.isFinite(scenePoint.y)) {
    return unsupported('invalid-scene-point');
  }
  const { type, x, y, width, height, rotationRadians = 0 } = shape;
  if (!['rectangle', 'diamond', 'ellipse'].includes(type)) return unsupported('unsupported-shape');
  if (![x, y, width, height, rotationRadians].every(Number.isFinite) || width <= 0 || height <= 0) {
    return unsupported('invalid-geometry');
  }
  const cx = x + width / 2;
  const cy = y + height / 2;
  const cosine = Math.cos(rotationRadians);
  const sine = Math.sin(rotationRadians);
  const dx = scenePoint.x - cx;
  const dy = scenePoint.y - cy;
  const query = { x: cosine * dx + sine * dy, y: -sine * dx + cosine * dy };
  if (![cx, cy, query.x, query.y].every(Number.isFinite)) return unsupported('indeterminate-numeric-range');

  const a = width / 2;
  const b = height / 2;
  let best;
  let tied = false;
  const consider = (point) => {
    const distance = Math.hypot(point.x - query.x, point.y - query.y);
    if (!Number.isFinite(distance)) return false;
    const tolerance = 1e-12 * Math.max(1, distance, best?.distance ?? 0);
    if (!best || distance < best.distance - tolerance) {
      best = { ...point, distance };
      tied = false;
    } else if (Math.abs(distance - best.distance) <= tolerance &&
        (Math.abs(point.x - best.x) > tolerance || Math.abs(point.y - best.y) > tolerance)) {
      tied = true;
      // Stable tie break: lowest y, then lowest x in local coordinates.
      if (point.y < best.y - tolerance ||
          (Math.abs(point.y - best.y) <= tolerance && point.x < best.x)) {
        best = { ...point, distance };
      }
    }
    return true;
  };

  if (type === 'rectangle' || type === 'diamond') {
    const vertices = type === 'rectangle'
      ? [{ x: -a, y: -b }, { x: a, y: -b }, { x: a, y: b }, { x: -a, y: b }]
      : [{ x: 0, y: -b }, { x: a, y: 0 }, { x: 0, y: b }, { x: -a, y: 0 }];
    for (let i = 0; i < vertices.length; i++) {
      const p = vertices[i];
      const q = vertices[(i + 1) % vertices.length];
      const vx = q.x - p.x;
      const vy = q.y - p.y;
      const t = Math.max(0, Math.min(1, ((query.x - p.x) * vx + (query.y - p.y) * vy) /
        (vx * vx + vy * vy)));
      if (!consider({ x: p.x + t * vx, y: p.y + t * vy })) {
        return unsupported('indeterminate-numeric-range');
      }
    }
  } else {
    const ratio = Math.max(a, b) / Math.min(a, b);
    if (!Number.isFinite(ratio) || ratio > 1e6) return unsupported('indeterminate-eccentricity');
    if (query.x === 0 && query.y === 0) {
      // The minor-axis endpoints are exactly equidistant; choose the upper one.
      best = a < b ? { x: -a, y: 0, distance: a } : { x: 0, y: -b, distance: b };
      tied = true;
    } else {
      const count = 128;
      const step = 2 * Math.PI / count;
      const objective = (theta) => {
        const px = a * Math.cos(theta);
        const py = b * Math.sin(theta);
        const ox = px - query.x;
        const oy = py - query.y;
        return ox * ox + oy * oy;
      };
      const candidates = [];
      for (let i = 0; i < count; i++) {
        const theta = i * step;
        const value = objective(theta);
        if (!Number.isFinite(value)) return unsupported('indeterminate-numeric-range');
        if (value <= objective(theta - step) && value <= objective(theta + step)) candidates.push(theta);
      }
      if (!candidates.length) return unsupported('indeterminate-search');
      for (const center of candidates) {
        let lo = center - step;
        let hi = center + step;
        const phi = (Math.sqrt(5) - 1) / 2;
        let left = hi - phi * (hi - lo);
        let right = lo + phi * (hi - lo);
        let fl = objective(left);
        let fr = objective(right);
        for (let i = 0; i < 64; i++) {
          if (fl <= fr) {
            hi = right; right = left; fr = fl;
            left = hi - phi * (hi - lo); fl = objective(left);
          } else {
            lo = left; left = right; fl = fr;
            right = lo + phi * (hi - lo); fr = objective(right);
          }
        }
        const theta = (lo + hi) / 2;
        if (!consider({ x: a * Math.cos(theta), y: b * Math.sin(theta) })) {
          return unsupported('indeterminate-numeric-range');
        }
      }
    }
  }

  const scene = {
    x: cx + cosine * best.x - sine * best.y,
    y: cy + sine * best.x + cosine * best.y,
  };
  if (![scene.x, scene.y, best.distance].every(Number.isFinite)) {
    return unsupported('indeterminate-numeric-range');
  }
  return {
    supported: true,
    local: { x: best.x, y: best.y },
    scene,
    distance: best.distance,
    tie: tied,
  };
}
