/**
 * Preview changing the pivot of a finite affine transform without moving its
 * current geometry. Corners are local to the serialized origin. The returned
 * rotatedCorners show a later rotation around the newly selected board point;
 * they do not alter the geometry-preserving transform.
 */
export function previewTransformOrigin(input) {
  const unsupported = (reason) => ({ supported: false, reason });
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return unsupported('invalid-input');
  }
  const { corners, oldOrigin, newOrigin, transform, rotationRadians = 0 } = input;
  if (!Array.isArray(corners) || corners.length < 1 || corners.length > 64) {
    return unsupported('invalid-corners');
  }
  const point = (p) => p && typeof p === 'object' &&
    Number.isFinite(p.x) && Number.isFinite(p.y);
  if (!point(oldOrigin) || !point(newOrigin)) return unsupported('invalid-origin');
  if (!transform || typeof transform !== 'object' ||
      !['a', 'b', 'c', 'd', 'tx', 'ty'].every(key => Number.isFinite(transform[key]))) {
    return unsupported('invalid-transform');
  }
  if (!Number.isFinite(rotationRadians)) return unsupported('invalid-rotation');
  if (!corners.every(point)) return unsupported('invalid-corners');

  const dx = newOrigin.x - oldOrigin.x;
  const dy = newOrigin.y - oldOrigin.y;
  // T_new = T_old + (A - I) * (newOrigin - oldOrigin).
  const adjusted = {
    a: transform.a,
    b: transform.b,
    c: transform.c,
    d: transform.d,
    tx: transform.tx + (transform.a - 1) * dx + transform.c * dy,
    ty: transform.ty + transform.b * dx + (transform.d - 1) * dy,
  };
  const boardCorners = corners.map(({ x, y }) => {
    const lx = x - oldOrigin.x;
    const ly = y - oldOrigin.y;
    return {
      x: oldOrigin.x + transform.a * lx + transform.c * ly + transform.tx,
      y: oldOrigin.y + transform.b * lx + transform.d * ly + transform.ty,
    };
  });
  const afterOriginChange = corners.map(({ x, y }) => {
    const lx = x - newOrigin.x;
    const ly = y - newOrigin.y;
    return {
      x: newOrigin.x + adjusted.a * lx + adjusted.c * ly + adjusted.tx,
      y: newOrigin.y + adjusted.b * lx + adjusted.d * ly + adjusted.ty,
    };
  });
  const cosine = Math.cos(rotationRadians);
  const sine = Math.sin(rotationRadians);
  const rotatedCorners = afterOriginChange.map(({ x, y }) => {
    const rx = x - newOrigin.x;
    const ry = y - newOrigin.y;
    return {
      x: newOrigin.x + cosine * rx - sine * ry,
      y: newOrigin.y + sine * rx + cosine * ry,
    };
  });
  if (![...Object.values(adjusted), ...boardCorners.flatMap(p => [p.x, p.y]),
    ...afterOriginChange.flatMap(p => [p.x, p.y]),
    ...rotatedCorners.flatMap(p => [p.x, p.y])].every(Number.isFinite)) {
    return unsupported('nonfinite-result');
  }
  return {
    supported: true,
    transform: adjusted,
    boardCorners,
    afterOriginChange,
    rotatedCorners,
  };
}
