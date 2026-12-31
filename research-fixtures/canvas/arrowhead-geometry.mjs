import { measureCanvasPathExtents } from './canvas-path-extents.mjs';

/**
 * Preview an unbound arrow's painted bounds without changing editor state.
 * Points and arrow dimensions are local-space values; each head tip is at an
 * endpoint and its base lies `headLength` units back along the path.
 */
export function measureCanvasArrowheadExtents(arrow) {
  const unsupported = (reason) => ({ supported: false, reason });

  if (!arrow || typeof arrow !== 'object' || Array.isArray(arrow)) {
    return unsupported('invalid-path');
  }
  if ((arrow.startBinding != null) || (arrow.endBinding != null)) {
    return unsupported('bound-arrow-unsupported');
  }
  if (!Number.isFinite(arrow.headLength) || arrow.headLength <= 0 ||
      !Number.isFinite(arrow.headWidth) || arrow.headWidth <= 0) {
    return unsupported('invalid-head-dimensions');
  }
  if (!Array.isArray(arrow.points) || arrow.points.length < 2) {
    return unsupported('collapsed-path');
  }
  if (!arrow.pivot || !arrow.translation ||
      !Number.isFinite(arrow.pivot.x) || !Number.isFinite(arrow.pivot.y) ||
      !Number.isFinite(arrow.translation.x) || !Number.isFinite(arrow.translation.y) ||
      !Number.isFinite(arrow.rotationRadians)) {
    return unsupported('nonfinite-transform');
  }

  for (const point of arrow.points) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        !Number.isFinite(point.radius) || point.radius < 0) {
      return unsupported('invalid-sample');
    }
  }

  const first = arrow.points[0];
  let startNeighbour;
  for (let i = 1; i < arrow.points.length; i += 1) {
    if (arrow.points[i].x !== first.x || arrow.points[i].y !== first.y) {
      startNeighbour = arrow.points[i];
      break;
    }
  }
  const last = arrow.points.at(-1);
  let endNeighbour;
  for (let i = arrow.points.length - 2; i >= 0; i -= 1) {
    if (arrow.points[i].x !== last.x || arrow.points[i].y !== last.y) {
      endNeighbour = arrow.points[i];
      break;
    }
  }
  if (!startNeighbour || !endNeighbour) return unsupported('collapsed-path');

  const transform = (point) => {
    const dx = point.x - arrow.pivot.x;
    const dy = point.y - arrow.pivot.y;
    const cosine = Math.cos(arrow.rotationRadians);
    const sine = Math.sin(arrow.rotationRadians);
    const x = arrow.pivot.x + arrow.translation.x + cosine * dx - sine * dy;
    const y = arrow.pivot.y + arrow.translation.y + sine * dx + cosine * dy;
    return Number.isFinite(dx) && Number.isFinite(dy) &&
      Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  };
  const makeHead = (tip, neighbour) => {
    const dx = neighbour.x - tip.x;
    const dy = neighbour.y - tip.y;
    const distance = Math.hypot(dx, dy);
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(distance) || distance === 0) {
      return null;
    }
    const alongX = dx / distance;
    const alongY = dy / distance;
    const halfWidth = arrow.headWidth / 2;
    const baseX = tip.x + alongX * arrow.headLength;
    const baseY = tip.y + alongY * arrow.headLength;
    const acrossX = -alongY * halfWidth;
    const acrossY = alongX * halfWidth;
    const vertices = [
      tip,
      { x: baseX + acrossX, y: baseY + acrossY },
      { x: baseX - acrossX, y: baseY - acrossY },
    ];
    if (vertices.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) return null;
    const sceneVertices = vertices.map(transform);
    return sceneVertices.some((vertex) => vertex === null) ? null : sceneVertices;
  };

  const startHead = makeHead(first, startNeighbour);
  const endHead = makeHead(last, endNeighbour);
  if (!startHead || !endHead) return unsupported('nonfinite-bounds');

  const shaft = measureCanvasPathExtents({
    type: 'freehand',
    points: arrow.points,
    pivot: arrow.pivot,
    translation: arrow.translation,
    rotationRadians: arrow.rotationRadians,
  });
  if (!shaft.supported) return shaft;

  const allVertices = [...startHead, ...endHead];
  const bounds = {
    minX: Math.min(shaft.bounds.minX, ...allVertices.map(({ x }) => x)),
    minY: Math.min(shaft.bounds.minY, ...allVertices.map(({ y }) => y)),
    maxX: Math.max(shaft.bounds.maxX, ...allVertices.map(({ x }) => x)),
    maxY: Math.max(shaft.bounds.maxY, ...allVertices.map(({ y }) => y)),
  };
  if (!Object.values(bounds).every(Number.isFinite)) return unsupported('nonfinite-bounds');

  return {
    supported: true,
    bounds,
    startHead,
    endHead,
    startTip: startHead[0],
    endTip: endHead[0],
    assumptions: {
      headShape: 'triangle',
      headDimensions: 'caller-supplied local-space length and width',
      transformOrder: 'rotate around pivot, then translate',
      shaft: 'round sample-disc bounds from measureCanvasPathExtents',
    },
  };
}
