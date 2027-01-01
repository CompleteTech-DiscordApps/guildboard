import { previewPathVertexEdit } from './path-anchors.mjs';

const refused = (reason) => ({ supported: false, reason });

function sceneVertices(element) {
  const pivotX = element.x + element.width / 2;
  const pivotY = element.y + element.height / 2;
  const cosine = Math.cos(element.angle);
  const sine = Math.sin(element.angle);
  return element.points.map(({ x, y }) => {
    const dx = element.x + x - pivotX;
    const dy = element.y + y - pivotY;
    return {
      x: pivotX + cosine * dx - sine * dy,
      y: pivotY + sine * dx + cosine * dy,
    };
  });
}

/**
 * Begin a detached preview that translates one unbound path segment in scene
 * space. Every preview starts from the original element; cancel discards it.
 */
export function beginScenePathSegmentDrag(element, segmentIndex, options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    return refused('invalid-options');
  }
  if (!element || typeof element !== 'object' || Array.isArray(element)) {
    return refused('invalid-geometry');
  }
  if (!Array.isArray(element.points) || element.points.length < 2 || element.points.some((point) =>
    !point || typeof point !== 'object' || Array.isArray(point) ||
    !Number.isFinite(point.x) || !Number.isFinite(point.y)) ||
      ![element.x, element.y, element.width, element.height, element.angle].every(Number.isFinite) ||
      element.width < 0 || element.height < 0) {
    return refused('invalid-geometry');
  }

  const originalVertices = sceneVertices(element);
  if (originalVertices.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) {
    return refused('invalid-geometry');
  }
  if (!Number.isInteger(segmentIndex) || segmentIndex < 0 || segmentIndex >= originalVertices.length - 1) {
    return refused('invalid-index');
  }

  // Only maxPoints is consumed by the shared helper; capture it for the drag.
  const capturedOptions = { maxPoints: options.maxPoints };

  // Reuse path-anchors validation and its rotation/rebasing convention before
  // exposing a preview handle. This checks bindings, point limits and geometry.
  const validation = previewPathVertexEdit(element, {
    kind: 'move', index: 0, point: originalVertices[0],
  }, capturedOptions);
  if (!validation.supported) return validation;

  let capturedElement;
  try {
    capturedElement = structuredClone(element);
  } catch {
    return refused('invalid-geometry');
  }

  return Object.freeze({
    preview(delta) {
      if (!delta || typeof delta !== 'object' || Array.isArray(delta) ||
          !Number.isFinite(delta.x) || !Number.isFinite(delta.y)) {
        return refused('invalid-delta');
      }
      const first = originalVertices[segmentIndex];
      const second = originalVertices[segmentIndex + 1];
      const movedFirst = { x: first.x + delta.x, y: first.y + delta.y };
      const movedSecond = { x: second.x + delta.x, y: second.y + delta.y };
      if (![movedFirst.x, movedFirst.y, movedSecond.x, movedSecond.y].every(Number.isFinite)) {
        return refused('invalid-geometry');
      }

      // Both targets are from the captured scene geometry. The second edit is
      // applied to a detached intermediate while preserving all world vertices.
      const firstEdit = previewPathVertexEdit(capturedElement, {
        kind: 'move', index: segmentIndex, point: movedFirst,
      }, capturedOptions);
      if (!firstEdit.supported) return firstEdit;
      const secondEdit = previewPathVertexEdit(firstEdit.element, {
        kind: 'move', index: segmentIndex + 1, point: movedSecond,
      }, capturedOptions);
      if (!secondEdit.supported) return secondEdit;
      return secondEdit;
    },
    cancel() {
      return { supported: false, cancelled: true, element: null };
    },
  });
}
