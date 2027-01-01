import { previewPathVertexEdit } from './path-anchors.mjs';

const refused = (reason) => ({ supported: false, reason });

function sceneVertices(element) {
  const pivot = { x: element.x + element.width / 2, y: element.y + element.height / 2 };
  const cosine = Math.cos(element.angle);
  const sine = Math.sin(element.angle);
  return element.points.map(({ x, y }) => {
    const dx = element.x + x - pivot.x;
    const dy = element.y + y - pivot.y;
    return {
      x: pivot.x + cosine * dx - sine * dy,
      y: pivot.y + sine * dx + cosine * dy,
    };
  });
}

/** Capture an unbound path end and preview a new length along its existing direction. */
export function beginScenePathLengthHandle(element, end, options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    return refused('invalid-options');
  }
  if (end !== 'start' && end !== 'end') return refused('invalid-end');

  const capturedOptions = { maxPoints: options.maxPoints };
  const validation = previewPathVertexEdit(element, {
    kind: 'move', index: 0, point: { x: 0, y: 0 },
  }, capturedOptions);
  if (!validation.supported) return validation;

  let captured;
  try {
    captured = structuredClone(element);
  } catch {
    return refused('invalid-geometry');
  }
  const vertices = sceneVertices(captured);
  if (vertices.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) {
    return refused('invalid-geometry');
  }
  const terminalIndex = end === 'start' ? 0 : vertices.length - 1;
  const anchorIndex = end === 'start' ? 1 : vertices.length - 2;
  const endpoint = vertices[terminalIndex];
  const anchor = vertices[anchorIndex];
  const dx = endpoint.x - anchor.x;
  const dy = endpoint.y - anchor.y;
  const currentLength = Math.hypot(dx, dy);
  if (!Number.isFinite(currentLength)) return refused('invalid-geometry');
  if (currentLength === 0) return refused('zero-length-direction');
  const direction = { x: dx / currentLength, y: dy / currentLength };

  return Object.freeze({
    preview(length) {
      if (typeof length !== 'number' || !Number.isFinite(length) || length <= 0) {
        return refused('invalid-length');
      }
      const point = {
        x: anchor.x + direction.x * length,
        y: anchor.y + direction.y * length,
      };
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return refused('invalid-geometry');
      return previewPathVertexEdit(captured, {
        kind: 'move', index: terminalIndex, point,
      }, capturedOptions);
    },
  });
}
