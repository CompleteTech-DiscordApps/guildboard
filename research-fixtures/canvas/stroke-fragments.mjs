/**
 * Return detached surviving runs of a sampled freehand stroke after a circular
 * footprint is removed. Points and the eraser share one coordinate space.
 * Numeric point fields besides x/y are treated as sampled attributes and are
 * linearly interpolated at cuts. Equal non-numeric fields are preserved.
 *
 * This is preview geometry only: it allocates no element identities and emits
 * no editor or collaboration commands.
 */
export function previewStrokeFragments(points, eraser, options = {}) {
  const unsupported = (reason) => ({ status: 'unsupported', reason, fragments: [] });
  if (!Array.isArray(points) || points.length === 0) return unsupported('invalid-points');
  const maxPoints = options.maxPoints ?? 1000;
  const maxFragments = options.maxFragments ?? 100;
  if (!Number.isInteger(maxPoints) || maxPoints < 1) return unsupported('invalid-point-limit');
  if (!Number.isInteger(maxFragments) || maxFragments < 1) return unsupported('invalid-fragment-limit');
  if (points.length > maxPoints) return unsupported('point-limit-exceeded');
  if (!eraser || typeof eraser !== 'object' || Array.isArray(eraser) ||
      ![eraser.x, eraser.y, eraser.radius].every(Number.isFinite) || eraser.radius < 0) {
    return unsupported('invalid-eraser');
  }

  let keys;
  for (const point of points) {
    if (!point || typeof point !== 'object' || Array.isArray(point) ||
        !Number.isFinite(point.x) || !Number.isFinite(point.y)) return unsupported('invalid-point');
    const pointKeys = Object.keys(point).filter((key) => key !== 'x' && key !== 'y').sort();
    if (keys === undefined) keys = pointKeys;
    if (pointKeys.length !== keys.length || pointKeys.some((key, i) => key !== keys[i])) {
      return unsupported('inconsistent-attributes');
    }
    for (const key of pointKeys) {
      const value = point[key];
      if (typeof value === 'number' ? !Number.isFinite(value) :
          points.some((other) => other && typeof other === 'object' && other[key] !== value)) {
        return unsupported('unsupported-attribute');
      }
    }
  }

  const radiusSquared = eraser.radius * eraser.radius;
  if (!Number.isFinite(radiusSquared)) return unsupported('invalid-eraser');
  const epsilon = options.epsilon ?? 1e-9;
  if (!Number.isFinite(epsilon) || epsilon < 0) return unsupported('invalid-epsilon');
  const distanceSquared = (point) => (point.x - eraser.x) ** 2 + (point.y - eraser.y) ** 2;
  const samePosition = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= epsilon;
  const interpolate = (a, b, t) => {
    const result = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    for (const key of keys ?? []) {
      result[key] = typeof a[key] === 'number' ? a[key] + (b[key] - a[key]) * t : a[key];
    }
    return result;
  };
  const cleanAppend = (run, point) => {
    if (!run.length || !samePosition(run[run.length - 1], point)) run.push(point);
  };
  const distinct = [];
  for (const point of points) if (!distinct.length || !samePosition(distinct[distinct.length - 1], point)) distinct.push(point);

  if (distinct.length === 1) {
    return distanceSquared(distinct[0]) <= radiusSquared
      ? { status: 'erased', fragments: [] }
      : { status: 'untouched', fragments: [distinct.map((point) => ({ ...point }))] };
  }

  const fragments = [];
  let run = null;
  let erasedAny = false;
  const finishRun = () => {
    if (run && run.length >= 2) fragments.push(run);
    run = null;
  };

  for (let i = 0; i < distinct.length - 1; i += 1) {
    const a = distinct[i];
    const b = distinct[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const fx = a.x - eraser.x;
    const fy = a.y - eraser.y;
    const quadratic = dx * dx + dy * dy;
    const linear = 2 * (fx * dx + fy * dy);
    const constant = fx * fx + fy * fy - radiusSquared;
    const discriminant = linear * linear - 4 * quadratic * constant;
    const cuts = [0, 1];
    if (discriminant > 0) {
      const root = Math.sqrt(discriminant);
      const t1 = (-linear - root) / (2 * quadratic);
      const t2 = (-linear + root) / (2 * quadratic);
      if (t1 > 0 && t1 < 1) cuts.push(t1);
      if (t2 > 0 && t2 < 1) cuts.push(t2);
    }
    cuts.sort((x, y) => x - y);
    let segmentHasKeptLength = false;
    for (let j = 0; j < cuts.length - 1; j += 1) {
      const start = cuts[j];
      const end = cuts[j + 1];
      if (end - start <= Number.EPSILON) continue;
      const midpoint = interpolate(a, b, (start + end) / 2);
      if (distanceSquared(midpoint) < radiusSquared) {
        erasedAny = true;
        finishRun();
      } else {
        segmentHasKeptLength = true;
        const p0 = interpolate(a, b, start);
        const p1 = interpolate(a, b, end);
        if (!run) run = [];
        cleanAppend(run, p0);
        cleanAppend(run, p1);
      }
    }
    if (!segmentHasKeptLength && cuts.length === 2) finishRun();
  }
  finishRun();

  // A tangent only adds a zero-measure contact and does not split a stroke.
  if (!erasedAny) return { status: 'untouched', fragments: [distinct.map((point) => ({ ...point }))] };
  if (fragments.length > maxFragments) return unsupported('fragment-budget-exceeded');
  return fragments.length
    ? { status: 'fragments', fragments }
    : { status: 'erased', fragments: [] };
}
