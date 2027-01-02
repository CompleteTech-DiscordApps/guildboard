const MAX_POINTS = 100_000;
// The current minimum-area search projects the whole hull once per hull edge.
// Bound that quadratic stage independently of the larger input-point limit.
const MAX_HULL_POINTS = 2_048;
const HALF_PI = Math.PI / 2;
const AREA_TIE_ULPS = 64;

/**
 * Return the deterministic minimum-area oriented rectangle for resolved board
 * points grouped by live element ID. This is a local preview geometry helper;
 * it does not resolve elements, touch handles, or mutate a scene.
 */
export function selectionEnclosure(groups) {
  if (!Array.isArray(groups)) throw new TypeError('groups must be an array');

  let count = 0;
  const ids = new Set();
  const points = [];
  for (const group of groups) {
    if (!group || typeof group !== 'object' || typeof group.id !== 'string' || !Array.isArray(group.points)) {
      throw new TypeError('each group must have a string id and points array');
    }
    if (ids.has(group.id)) throw new TypeError('element IDs must be unique');
    ids.add(group.id);
    count += group.points.length;
    if (count > MAX_POINTS) throw new RangeError(`selection exceeds ${MAX_POINTS} points`);
    for (const point of group.points) {
      if (!point || typeof point !== 'object' || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        throw new TypeError('points must have finite numeric x and y coordinates');
      }
      points.push({ x: point.x, y: point.y });
    }
  }
  if (points.length === 0) return null;

  points.sort((a, b) => a.x - b.x || a.y - b.y);
  finite(points.at(-1).x - points[0].x, 'x span overflow');
  let minY = Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  finite(maxY - minY, 'y span overflow');
  const unique = points.filter((point, index) => index === 0 || point.x !== points[index - 1].x || point.y !== points[index - 1].y);
  if (unique.length === 1) return pointRectangle(unique[0]);

  const hull = convexHull(unique);
  if (hull.length === 2) return lineRectangle(hull[0], hull[1]);
  if (hull.length > MAX_HULL_POINTS) {
    throw new RangeError(`selection hull exceeds ${MAX_HULL_POINTS} points`);
  }

  let best;
  for (let i = 0; i < hull.length; i += 1) {
    const start = hull[i];
    const end = hull[(i + 1) % hull.length];
    const dx = finite(end.x - start.x, 'edge difference overflow');
    const dy = finite(end.y - start.y, 'edge difference overflow');
    const rawAngle = Math.atan2(dy, dx);
    let angle = ((rawAngle % HALF_PI) + HALF_PI) % HALF_PI;
    if (angle < Number.EPSILON * 8 || HALF_PI - angle < Number.EPSILON * 8) angle = 0;
    const candidate = projectRectangle(hull, angle);
    if (!best || isBetter(candidate, best)) best = candidate;
  }
  return best.rectangle;
}

function convexHull(points) {
  const lower = [];
  for (const point of points) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper = [];
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const point = points[i];
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), point) <= 0) upper.pop();
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function cross(origin, a, b) {
  const ax = finite(a.x - origin.x, 'hull difference overflow');
  const ay = finite(a.y - origin.y, 'hull difference overflow');
  const bx = finite(b.x - origin.x, 'hull difference overflow');
  const by = finite(b.y - origin.y, 'hull difference overflow');
  return finite(finite(ax * by, 'hull product overflow') - finite(ay * bx, 'hull product overflow'), 'hull cross product overflow');
}

function projectRectangle(points, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const origin = points[0];
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const point of points) {
    const x = finite(point.x - origin.x, 'projection difference overflow');
    const y = finite(point.y - origin.y, 'projection difference overflow');
    const u = finite(finite(x * cos, 'projection overflow') + finite(y * sin, 'projection overflow'), 'projection overflow');
    const v = finite(finite(-x * sin, 'projection overflow') + finite(y * cos, 'projection overflow'), 'projection overflow');
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  const width = finite(maxU - minU, 'rectangle width overflow');
  const height = finite(maxV - minV, 'rectangle height overflow');
  const candidateArea = finite(width * height, 'rectangle area overflow');
  const centerU = minU / 2 + maxU / 2;
  const centerV = minV / 2 + maxV / 2;
  const center = {
    x: finite(origin.x + (centerU * cos - centerV * sin), 'rectangle center overflow'),
    y: finite(origin.y + (centerU * sin + centerV * cos), 'rectangle center overflow'),
  };
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const corners = [
    corner(center, -halfWidth, -halfHeight, cos, sin),
    corner(center, halfWidth, -halfHeight, cos, sin),
    corner(center, halfWidth, halfHeight, cos, sin),
    corner(center, -halfWidth, halfHeight, cos, sin),
  ];
  return { angle, area: candidateArea, rectangle: { corners, center, width, height, angle } };
}

function corner(center, u, v, cos, sin) {
  return {
    x: finite(center.x + u * cos - v * sin, 'rectangle corner overflow'),
    y: finite(center.y + u * sin + v * cos, 'rectangle corner overflow'),
  };
}

function isBetter(candidate, current) {
  const tolerance = AREA_TIE_ULPS * Number.EPSILON * Math.max(Math.abs(candidate.area), Math.abs(current.area));
  if (candidate.area < current.area - tolerance) return true;
  return Math.abs(candidate.area - current.area) <= tolerance && candidate.angle < current.angle;
}

function pointRectangle(point) {
  const corners = Array.from({ length: 4 }, () => ({ x: point.x, y: point.y }));
  return { corners, center: { x: point.x, y: point.y }, width: 0, height: 0, angle: 0 };
}

function lineRectangle(start, end) {
  const dx = finite(end.x - start.x, 'line difference overflow');
  const dy = finite(end.y - start.y, 'line difference overflow');
  let angle = Math.atan2(dy, dx);
  if (angle < 0) angle += Math.PI;
  const width = finite(Math.hypot(dx, dy), 'line length overflow');
  const center = { x: start.x / 2 + end.x / 2, y: start.y / 2 + end.y / 2 };
  const ux = Math.cos(angle) * width / 2;
  const uy = Math.sin(angle) * width / 2;
  const first = { x: finite(center.x - ux, 'line corner overflow'), y: finite(center.y - uy, 'line corner overflow') };
  const second = { x: finite(center.x + ux, 'line corner overflow'), y: finite(center.y + uy, 'line corner overflow') };
  return { corners: [first, second, second, first], center, width, height: 0, angle };
}

function finite(value, message) {
  if (!Number.isFinite(value)) throw new RangeError(message);
  return value;
}
