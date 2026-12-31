/**
 * Build a detached line/arrow vertex-edit preview. Edit points are in scene
 * coordinates; stored points remain relative to the element's x/y origin.
 * Rotation is about the center derived from x/y/width/height. After an edit,
 * the inverse-rotated world points are rebased to a zero-based local box and
 * the new origin compensates for the resulting rotated pivot.
 */
export function previewPathVertexEdit(element, edit, options = {}) {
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
  if ((element.startBinding != null) || (element.endBinding != null)) {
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
  if (!edit || typeof edit !== 'object' || Array.isArray(edit)) return refuse('invalid-edit');
  if (!['move', 'insert', 'remove'].includes(edit.kind)) return refuse('edit-kind-unsupported');
  if (!Number.isInteger(edit.index)) return refuse('invalid-index');
  const maxIndex = edit.kind === 'insert' ? element.points.length : element.points.length - 1;
  if (edit.index < 0 || edit.index > maxIndex) return refuse('index-out-of-range');
  if (edit.kind !== 'remove' && (!edit.point || !Number.isFinite(edit.point.x) || !Number.isFinite(edit.point.y))) {
    return refuse('invalid-point');
  }
  if (edit.kind === 'insert' && element.points.length >= maxPoints) return refuse('point-limit-exceeded');
  if (edit.kind === 'remove' && element.points.length <= 2) return refuse('too-few-points');

  const pivot = { x: element.x + element.width / 2, y: element.y + element.height / 2 };
  const cosine = Math.cos(element.angle);
  const sine = Math.sin(element.angle);
  if (![pivot.x, pivot.y, cosine, sine].every(Number.isFinite)) return refuse('invalid-geometry');
  const toScene = ({ x, y }) => {
    const dx = element.x + x - pivot.x;
    const dy = element.y + y - pivot.y;
    return { x: pivot.x + cosine * dx - sine * dy, y: pivot.y + sine * dx + cosine * dy };
  };
  let scenePoints = Array.from(element.points, toScene);
  if (edit.kind === 'move') scenePoints[edit.index] = { x: edit.point.x, y: edit.point.y };
  if (edit.kind === 'insert') scenePoints.splice(edit.index, 0, { x: edit.point.x, y: edit.point.y });
  if (edit.kind === 'remove') scenePoints.splice(edit.index, 1);
  if (scenePoints.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
    return refuse('invalid-geometry');
  }

  // Rotate the intended world coordinates back about the world origin. The
  // center of this local bounding box determines the new pivot; choosing the
  // pivot as the rotated box center lets the serialized local minima be zero
  // without moving any point in world space.
  const localPoints = scenePoints.map(({ x, y }) => ({
    x: cosine * x + sine * y,
    y: -sine * x + cosine * y,
  }));
  if (localPoints.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
    return refuse('invalid-geometry');
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of localPoints) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  const width = maxX - minX;
  const height = maxY - minY;
  const localCenter = { x: minX + width / 2, y: minY + height / 2 };
  const nextPivot = {
    x: cosine * localCenter.x - sine * localCenter.y,
    y: sine * localCenter.x + cosine * localCenter.y,
  };
  const x = nextPivot.x - width / 2;
  const y = nextPivot.y - height / 2;
  const points = localPoints.map((point) => ({ x: point.x - minX, y: point.y - minY }));
  if (![width, height, x, y, ...points.flatMap((point) => [point.x, point.y])].every(Number.isFinite)) {
    return refuse('invalid-geometry');
  }

  let detached;
  try {
    detached = structuredClone(element);
  } catch {
    return refuse('invalid-geometry');
  }
  detached.x = x;
  detached.y = y;
  detached.width = width;
  detached.height = height;
  detached.points = points;
  return { supported: true, element: detached };
}
