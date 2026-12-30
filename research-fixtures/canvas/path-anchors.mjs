/**
 * Build a detached line/arrow vertex-edit preview. Edit points are in scene
 * coordinates; stored points remain relative to the element's x/y origin.
 * Rotation is about the center derived from x/y/width/height. After an edit,
 * the origin and extents are rebased while retaining that scene-space pivot.
 */
export function previewPathVertexEdit(element, edit, options = {}) {
  const refuse = (reason) => ({ supported: false, reason });
  if (!element || typeof element !== 'object' || Array.isArray(element)) {
    return refuse('invalid-geometry');
  }
  if (element.type !== 'line' && element.type !== 'arrow') {
    return refuse('path-type-unsupported');
  }
  if ((element.startBinding != null) || (element.endBinding != null)) {
    return refuse('bindings-unsupported');
  }
  if (!Array.isArray(element.points) || element.points.some((point) =>
    !point || typeof point !== 'object' || !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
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
  const toLocalAbsolute = ({ x, y }) => {
    const dx = x - pivot.x;
    const dy = y - pivot.y;
    return { x: pivot.x + cosine * dx + sine * dy, y: pivot.y - sine * dx + cosine * dy };
  };
  let scenePoints = element.points.map(toScene);
  if (edit.kind === 'move') scenePoints[edit.index] = { x: edit.point.x, y: edit.point.y };
  if (edit.kind === 'insert') scenePoints.splice(edit.index, 0, { x: edit.point.x, y: edit.point.y });
  if (edit.kind === 'remove') scenePoints.splice(edit.index, 1);
  if (scenePoints.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
    return refuse('invalid-geometry');
  }

  const localPoints = scenePoints.map(toLocalAbsolute);
  const minX = Math.min(...localPoints.map((point) => point.x));
  const minY = Math.min(...localPoints.map((point) => point.y));
  const maxX = Math.max(...localPoints.map((point) => point.x));
  const maxY = Math.max(...localPoints.map((point) => point.y));
  const width = maxX - minX;
  const height = maxY - minY;
  const x = pivot.x - width / 2;
  const y = pivot.y - height / 2;
  const points = localPoints.map((point) => ({ x: point.x - x, y: point.y - y }));
  if (![width, height, x, y, ...points.flatMap((point) => [point.x, point.y])].every(Number.isFinite)) {
    return refuse('invalid-geometry');
  }

  return {
    supported: true,
    element: { ...element, x, y, width, height, points },
  };
}
