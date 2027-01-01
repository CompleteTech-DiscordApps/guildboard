const refuse = reason => ({ supported: false, reason });
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Match path-anchors.mjs, including its rotation about the serialized box center.
function toScene(element, point, cosine, sine) {
  const cx = element.x + element.width / 2;
  const cy = element.y + element.height / 2;
  const dx = element.x + point.x - cx;
  const dy = element.y + point.y - cy;
  return { x: cx + cosine * dx - sine * dy, y: cy + sine * dx + cosine * dy };
}

function validGeometry(element, cosine, sine) {
  const { x, y, width, height, points } = element;
  if (![x, y, width, height, cosine, sine].every(Number.isFinite) ||
      width < 0 || height < 0 || !Array.isArray(points)) return false;
  for (const point of points) {
    if (!isRecord(point) || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    const world = toScene(element, point, cosine, sine);
    if (!Number.isFinite(world.x) || !Number.isFinite(world.y)) return false;
  }
  return true;
}

// Rotation and translation preserve distances. Work in local coordinates so
// the review measurement is independent of the scene origin and new bounds.
function maximumDisplacement(points, start, end) {
  const a = points[start];
  const b = points[end];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(length)) return NaN;
  const ux = length === 0 ? 0 : dx / length;
  const uy = length === 0 ? 0 : dy / length;
  let maximum = 0;
  for (let i = start + 1; i < end; i++) {
    const point = points[i];
    const x = point.x - a.x;
    const y = point.y - a.y;
    const endX = point.x - b.x;
    const endY = point.y - b.y;
    // Test from each end so a repeated endpoint always has zero distance.
    let distance;
    if (length === 0 || x * ux + y * uy <= 0) distance = Math.hypot(x, y);
    else if (endX * ux + endY * uy >= 0) distance = Math.hypot(endX, endY);
    else distance = Math.abs(x * uy - y * ux);
    maximum = Math.max(maximum, distance);
  }
  return maximum;
}

function rebase(element, cosine, sine) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { x, y } of element.points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const width = maxX - minX;
  const height = maxY - minY;
  // Only the box changes. Project its new center through the old transform
  // once, then translate the surviving local points to zero-based bounds.
  const center = { x: minX + width / 2, y: minY + height / 2 };
  const pivot = toScene(element, center, cosine, sine);
  element.x = pivot.x - width / 2;
  element.y = pivot.y - height / 2;
  element.width = width;
  element.height = height;
  element.points = element.points.map(({ x, y }) => ({ x: x - minX, y: y - minY }));
}

/**
 * Preview one straight segment between distinct original vertex indices.
 * originalRange is inclusive in path order, even for a backwards selection.
 * Adjacent vertices return an unchanged copy with zero displacement.
 */
export function previewPathRangeStraighten(element, firstIndex, secondIndex, options = {}) {
  if (!isRecord(options)) return refuse('invalid-options');
  const { maxPoints = 100 } = options;
  if (!Number.isSafeInteger(maxPoints) || maxPoints < 2) return refuse('invalid-point-limit');
  if (!isRecord(element)) return refuse('invalid-geometry');
  if ((element.type !== 'line' && element.type !== 'arrow') || element.elbowed) {
    return refuse('path-type-unsupported');
  }
  if (element.isDeleted) return refuse('path-deleted');
  if (element.startBinding != null || element.endBinding != null) return refuse('bindings-unsupported');
  if (!Array.isArray(element.points)) return refuse('invalid-geometry');
  if (element.points.length < 2) return refuse('too-few-points');
  if (element.points.length > maxPoints) return refuse('point-limit-exceeded');
  if (!Number.isInteger(firstIndex) || !Number.isInteger(secondIndex)) return refuse('invalid-index');
  const startIndex = Math.min(firstIndex, secondIndex);
  const endIndex = Math.max(firstIndex, secondIndex);
  if (startIndex < 0 || endIndex >= element.points.length) return refuse('index-out-of-range');
  if (startIndex === endIndex) return refuse('invalid-range');

  let preview;
  try {
    preview = structuredClone(element);
  } catch {
    return refuse('invalid-geometry');
  }
  if (!Number.isFinite(preview.angle)) return refuse('invalid-geometry');
  const cosine = Math.cos(preview.angle);
  const sine = Math.sin(preview.angle);
  if (!validGeometry(preview, cosine, sine)) return refuse('invalid-geometry');

  const removedCount = endIndex - startIndex - 1;
  let maxDisplacement = 0;
  if (removedCount > 0) {
    maxDisplacement = maximumDisplacement(preview.points, startIndex, endIndex);
    if (!Number.isFinite(maxDisplacement)) return refuse('invalid-geometry');
    preview.points = preview.points.toSpliced(startIndex + 1, removedCount);
    rebase(preview, cosine, sine);
    if (!validGeometry(preview, cosine, sine)) return refuse('invalid-geometry');
  }
  return {
    supported: true, element: preview, originalRange: { startIndex, endIndex },
    removedCount, maxDisplacement,
  };
}
