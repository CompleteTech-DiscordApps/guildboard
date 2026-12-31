const refused = (reason) => ({ supported: false, reason });

function finitePoint(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Number.isFinite(value.x) && Number.isFinite(value.y);
}

function sceneVertices(element) {
  const pivotX = element.x + element.width / 2;
  const pivotY = element.y + element.height / 2;
  const cosine = Math.cos(element.angle);
  const sine = Math.sin(element.angle);
  if (![pivotX, pivotY, cosine, sine].every(Number.isFinite)) return null;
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
 * Find the closest interior point on an unbound line or arrow.
 * screenPoint and editorOffset are client-pixel coordinates. The viewport
 * follows `client = editorOffset + (scene + scroll) * zoom`.
 */
export function projectPathInsertionPoint(paths, screenPoint, viewport, pixelTolerance, options = {}) {
  if (!Array.isArray(paths) || !finitePoint(screenPoint) || !viewport || typeof viewport !== 'object' ||
      Array.isArray(viewport) || !finitePoint(viewport.editorOffset) ||
      !Number.isFinite(viewport.scrollX) || !Number.isFinite(viewport.scrollY) ||
      !Number.isFinite(viewport.zoom) || viewport.zoom <= 0 ||
      !Number.isFinite(pixelTolerance) || pixelTolerance < 0) return refused('invalid-input');

  const maxPointsPerPath = options.maxPointsPerPath ?? 100;
  const maxTotalPoints = options.maxTotalPoints ?? 5000;
  if (!Number.isInteger(maxPointsPerPath) || maxPointsPerPath < 2 ||
      !Number.isInteger(maxTotalPoints) || maxTotalPoints < 2) return refused('invalid-point-limit');

  const eligible = [];
  const eligibleIds = new Set();
  let totalPoints = 0;
  for (const path of paths) {
    if (!path || typeof path !== 'object' || Array.isArray(path)) return refused('invalid-geometry');
    if (path.type !== 'line' && path.type !== 'arrow') continue;
    if (path.startBinding != null || path.endBinding != null) continue;
    if (typeof path.id !== 'string' || !path.id || !Array.isArray(path.points) ||
        path.points.length < 2 || ![path.x, path.y, path.width, path.height, path.angle].every(Number.isFinite) ||
        path.width < 0 || path.height < 0 || path.points.some((point) => !finitePoint(point))) {
      return refused('invalid-geometry');
    }
    if (eligibleIds.has(path.id)) return refused('invalid-geometry');
    eligibleIds.add(path.id);
    if (path.points.length > maxPointsPerPath) return refused('point-limit-exceeded');
    totalPoints += path.points.length;
    if (totalPoints > maxTotalPoints) return refused('point-limit-exceeded');
    const vertices = sceneVertices(path);
    if (!vertices || vertices.some((point) => !finitePoint(point))) return refused('invalid-geometry');
    eligible.push({ id: path.id, vertices });
  }

  const toScreen = ({ x, y }) => ({
    x: viewport.editorOffset.x + (x + viewport.scrollX) * viewport.zoom,
    y: viewport.editorOffset.y + (y + viewport.scrollY) * viewport.zoom,
  });
  let nearest = null;
  for (const path of eligible) {
    const screenVertices = path.vertices.map(toScreen);
    if (screenVertices.some((point) => !finitePoint(point))) return refused('invalid-geometry');
    for (let segmentIndex = 0; segmentIndex < screenVertices.length - 1; segmentIndex += 1) {
      const start = screenVertices[segmentIndex];
      const end = screenVertices[segmentIndex + 1];
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const lengthSquared = dx * dx + dy * dy;
      if (!Number.isFinite(lengthSquared)) return refused('invalid-geometry');
      if (lengthSquared === 0) continue;
      const rawFraction = ((screenPoint.x - start.x) * dx + (screenPoint.y - start.y) * dy) / lengthSquared;
      const fraction = Math.max(0, Math.min(1, rawFraction));
      // Endpoints already have vertices. Only interior projections can insert.
      if (fraction <= 0 || fraction >= 1) continue;
      const projectedScreen = { x: start.x + fraction * dx, y: start.y + fraction * dy };
      const distance = Math.hypot(screenPoint.x - projectedScreen.x, screenPoint.y - projectedScreen.y);
      if (!Number.isFinite(distance)) return refused('invalid-geometry');
      const candidate = {
        pathId: path.id,
        segmentIndex,
        fraction,
        scenePoint: {
          x: path.vertices[segmentIndex].x + fraction * (path.vertices[segmentIndex + 1].x - path.vertices[segmentIndex].x),
          y: path.vertices[segmentIndex].y + fraction * (path.vertices[segmentIndex + 1].y - path.vertices[segmentIndex].y),
        },
        distancePixels: distance,
      };
      if (!finitePoint(candidate.scenePoint)) return refused('invalid-geometry');
      if (!nearest || distance < nearest.distancePixels ||
          (distance === nearest.distancePixels &&
            (candidate.pathId < nearest.pathId ||
              (candidate.pathId === nearest.pathId && candidate.segmentIndex < nearest.segmentIndex)))) {
        nearest = candidate;
      }
    }
  }
  if (!nearest || nearest.distancePixels > pixelTolerance) return { supported: true, insertion: null };
  return { supported: true, insertion: nearest };
}
