const DEFAULT_MAX_POINTS = 4096;

const unsupported = (reason) => ({ supported: false, reason });
const finitePoint = (point) => point && typeof point === 'object' && !Array.isArray(point) &&
  Number.isFinite(point.x) && Number.isFinite(point.y);

function toWorld(point, element, cosine, sine) {
  return {
    x: element.x + cosine * point.x - sine * point.y,
    y: element.y + sine * point.x + cosine * point.y,
  };
}

function makeFragment(element, worldPoints, angle, startArrowhead, endArrowhead) {
  // Rebasing in the element's unrotated local plane keeps angle unchanged and
  // makes the first local point (0, 0), without changing any world vertex.
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const local = worldPoints.map((point) => ({
    x: cosine * (point.x - element.x) + sine * (point.y - element.y),
    y: -sine * (point.x - element.x) + cosine * (point.y - element.y),
  }));
  const minX = Math.min(...local.map((point) => point.x));
  const minY = Math.min(...local.map((point) => point.y));
  const origin = {
    x: element.x + cosine * minX - sine * minY,
    y: element.y + sine * minX + cosine * minY,
  };
  const points = local.map((point) => ({ x: point.x - minX, y: point.y - minY }));
  const width = Math.max(...points.map((point) => point.x));
  const height = Math.max(...points.map((point) => point.y));
  const fragment = { ...element };
  delete fragment.id;
  return {
    ...fragment,
    x: origin.x,
    y: origin.y,
    width,
    height,
    angle,
    points,
    startBinding: null,
    endBinding: null,
    startArrowhead,
    endArrowhead,
  };
}

/**
 * Split an unbound line or arrow preview at a segment and fraction.
 * World-coordinate reconstruction and total length use a relative tolerance
 * of 1e-9 (scaled by max(1, coordinate magnitude or length)); this tolerance
 * is for independent checks, not a rounding step in the returned geometry.
 */
export function splitScenePath(element, segmentIndex, fraction, { maxPoints = DEFAULT_MAX_POINTS } = {}) {
  if (!element || typeof element !== 'object' || Array.isArray(element)) return unsupported('invalid-element');
  if (element.startBinding != null || element.endBinding != null) return unsupported('unsupported-binding');
  if (element.type !== 'line' && element.type !== 'arrow') return unsupported('unsupported-type');
  if (![element.x, element.y, element.width, element.height].every(Number.isFinite) ||
      !Number.isFinite(element.angle ?? 0) || !Array.isArray(element.points) ||
      element.points.length < 2 || !element.points.every(finitePoint)) return unsupported('invalid-geometry');
  if (!Number.isSafeInteger(maxPoints) || maxPoints < 2) return unsupported('invalid-point-budget');
  if (element.points.length > maxPoints) return unsupported('point-budget');
  if (!Number.isSafeInteger(segmentIndex) || segmentIndex < 0 || segmentIndex >= element.points.length - 1 ||
      !Number.isFinite(fraction) || fraction < 0 || fraction > 1) return unsupported('invalid-segment');

  const angle = element.angle ?? 0;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const world = element.points.map((point) => toWorld(point, element, cosine, sine));
  if (!world.every(finitePoint)) return unsupported('unrepresentable-coordinate');
  const start = world[segmentIndex];
  const end = world[segmentIndex + 1];
  const segmentLength = Math.hypot(end.x - start.x, end.y - start.y);
  if (!Number.isFinite(segmentLength)) return unsupported('unrepresentable-coordinate');
  if (segmentLength === 0 && fraction > 0 && fraction < 1) return unsupported('degenerate-segment');

  // Compute the seam once. Both detached fragments reuse this exact pair.
  const seam = {
    x: start.x + fraction * (end.x - start.x),
    y: start.y + fraction * (end.y - start.y),
  };
  if (!finitePoint(seam)) return unsupported('unrepresentable-coordinate');

  let leftWorld;
  let rightWorld;
  if (fraction === 0) {
    leftWorld = world.slice(0, segmentIndex + 1);
    rightWorld = world.slice(segmentIndex);
  } else if (fraction === 1) {
    leftWorld = world.slice(0, segmentIndex + 2);
    rightWorld = world.slice(segmentIndex + 1);
  } else {
    leftWorld = [...world.slice(0, segmentIndex + 1), seam];
    rightWorld = [seam, ...world.slice(segmentIndex + 1)];
  }
  if (leftWorld.length < 2 || rightWorld.length < 2) return unsupported('degenerate-fragment');
  if (leftWorld.length + rightWorld.length > maxPoints) return unsupported('point-budget');
  const lengthOf = (points) => points.slice(1).reduce((sum, point, index) =>
    sum + Math.hypot(point.x - points[index].x, point.y - points[index].y), 0);
  const originalLength = lengthOf(world);
  const fragmentLength = lengthOf(leftWorld) + lengthOf(rightWorld);
  if (![originalLength, fragmentLength].every(Number.isFinite)) return unsupported('unrepresentable-coordinate');

  return {
    supported: true,
    seam: { x: seam.x, y: seam.y },
    fragments: [
      makeFragment(element, leftWorld, angle, element.startArrowhead ?? null, null),
      makeFragment(element, rightWorld, angle, null, element.endArrowhead ?? null),
    ],
    originalLength,
    fragmentLength,
  };
}
