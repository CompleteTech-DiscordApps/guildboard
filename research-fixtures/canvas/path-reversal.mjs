/** Build a detached preview with the vertex order of an unbound path reversed. */
export function previewPathReversal(element, options = {}) {
  const refuse = (reason) => ({ supported: false, reason });
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    return refuse('invalid-options');
  }
  if (!element || typeof element !== 'object' || Array.isArray(element)) {
    return refuse('invalid-geometry');
  }
  if (element.type !== 'line' && element.type !== 'arrow') {
    return refuse('path-type-unsupported');
  }
  if (element.startBinding != null || element.endBinding != null) {
    return refuse('bindings-unsupported');
  }
  if (!Array.isArray(element.points) || Array.from(element.points).some((point) =>
    !point || typeof point !== 'object' || Array.isArray(point) ||
    !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
    return refuse('invalid-geometry');
  }
  if (element.points.length < 2) return refuse('too-few-points');
  if (![element.x, element.y, element.width, element.height, element.angle].every(Number.isFinite) ||
      element.width < 0 || element.height < 0) {
    return refuse('invalid-geometry');
  }
  const maxPoints = options.maxPoints ?? 100;
  if (!Number.isInteger(maxPoints) || maxPoints < 2) return refuse('invalid-point-limit');
  if (element.points.length > maxPoints) return refuse('point-limit-exceeded');

  const xs = element.points.map(({ x }) => x);
  const ys = element.points.map(({ y }) => y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  if (!close(minX, 0) || !close(minY, 0) ||
      !close(maxX, element.width) || !close(maxY, element.height)) {
    return refuse('inconsistent-geometry');
  }
  const pivotX = element.x + element.width / 2;
  const pivotY = element.y + element.height / 2;
  const cosine = Math.cos(element.angle);
  const sine = Math.sin(element.angle);
  if (![pivotX, pivotY, cosine, sine].every(Number.isFinite) ||
      Array.from(element.points).some(({ x, y }) => {
        const dx = element.x + x - pivotX;
        const dy = element.y + y - pivotY;
        return !Number.isFinite(pivotX + cosine * dx - sine * dy) ||
          !Number.isFinite(pivotY + sine * dx + cosine * dy);
      })) {
    return refuse('invalid-geometry');
  }

  let reversed;
  try {
    reversed = structuredClone(element);
  } catch {
    return refuse('invalid-geometry');
  }
  reversed.points = Array.from(element.points, ({ x, y }) => ({ x, y })).reverse();
  const hasStart = Object.hasOwn(element, 'startArrowhead');
  const hasEnd = Object.hasOwn(element, 'endArrowhead');
  if (hasStart || hasEnd) {
    if (hasEnd) reversed.startArrowhead = structuredClone(element.endArrowhead);
    else delete reversed.startArrowhead;
    if (hasStart) reversed.endArrowhead = structuredClone(element.startArrowhead);
    else delete reversed.endArrowhead;
  }
  return { supported: true, element: reversed };
}
