const MAX_SCENE_ELEMENTS = 10_000;
const MAX_POINTS_PER_ELEMENT = 1_024;
const EPSILON = 1e-9;

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const insideRect = ([x, y], rect) =>
  x >= rect.left - EPSILON && x <= rect.right + EPSILON &&
  y >= rect.top - EPSILON && y <= rect.bottom + EPSILON;

function normalizedRect(first, second) {
  if (!Array.isArray(first) || first.length !== 2 || !first.every(finite) ||
      !Array.isArray(second) || second.length !== 2 || !second.every(finite)) {
    throw new TypeError('drag endpoints must be finite [x, y] pairs');
  }
  return {
    left: Math.min(first[0], second[0]),
    right: Math.max(first[0], second[0]),
    top: Math.min(first[1], second[1]),
    bottom: Math.max(first[1], second[1]),
  };
}

function rotatePoint(point, center, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const x = point[0] - center[0];
  const y = point[1] - center[1];
  return [center[0] + x * cos - y * sin, center[1] + x * sin + y * cos];
}

function boxCorners(element, diamond = false) {
  const { x, y, width, height, angle } = element;
  const center = [x + width / 2, y + height / 2];
  const raw = diamond
    ? [[x + width / 2, y], [x + width, y + height / 2], [x + width / 2, y + height], [x, y + height / 2]]
    : [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
  return raw.map((point) => rotatePoint(point, center, angle));
}

function orientation(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(point, a, b) {
  return Math.abs(orientation(a, b, point)) <= EPSILON &&
    point[0] >= Math.min(a[0], b[0]) - EPSILON && point[0] <= Math.max(a[0], b[0]) + EPSILON &&
    point[1] >= Math.min(a[1], b[1]) - EPSILON && point[1] <= Math.max(a[1], b[1]) + EPSILON;
}

function segmentsIntersect(a, b, c, d) {
  const abC = orientation(a, b, c);
  const abD = orientation(a, b, d);
  const cdA = orientation(c, d, a);
  const cdB = orientation(c, d, b);
  if (((abC > EPSILON && abD < -EPSILON) || (abC < -EPSILON && abD > EPSILON)) &&
      ((cdA > EPSILON && cdB < -EPSILON) || (cdA < -EPSILON && cdB > EPSILON))) return true;
  return (Math.abs(abC) <= EPSILON && onSegment(c, a, b)) ||
    (Math.abs(abD) <= EPSILON && onSegment(d, a, b)) ||
    (Math.abs(cdA) <= EPSILON && onSegment(a, c, d)) ||
    (Math.abs(cdB) <= EPSILON && onSegment(b, c, d));
}

function rectCorners(rect) {
  return [[rect.left, rect.top], [rect.right, rect.top], [rect.right, rect.bottom], [rect.left, rect.bottom]];
}

function polygonContains(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[j];
    const b = polygon[i];
    if (onSegment(point, a, b)) return true;
    if ((a[1] > point[1]) !== (b[1] > point[1]) &&
        point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function polygonHitsRect(polygon, rect) {
  if (polygon.some((point) => insideRect(point, rect))) return true;
  const corners = rectCorners(rect);
  if (corners.some((point) => polygonContains(point, polygon))) return true;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    for (let j = 0; j < corners.length; j++) {
      if (segmentsIntersect(a, b, corners[j], corners[(j + 1) % corners.length])) return true;
    }
  }
  return false;
}

function segmentHitsRect(a, b, rect) {
  if (insideRect(a, rect) || insideRect(b, rect)) return true;
  const corners = rectCorners(rect);
  for (let i = 0; i < corners.length; i++) {
    if (segmentsIntersect(a, b, corners[i], corners[(i + 1) % corners.length])) return true;
  }
  return false;
}

function ellipseBounds(element) {
  const { x, y, width, height, angle } = element;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const rx = width / 2;
  const ry = height / 2;
  return {
    center: [x + rx, y + ry],
    ex: Math.hypot(rx * cos, ry * sin),
    ey: Math.hypot(rx * sin, ry * cos),
  };
}

function ellipseHitsRect(element, rect) {
  const { center, ex, ey } = ellipseBounds(element);
  const rx = element.width / 2;
  const ry = element.height / 2;
  if (rx === 0 || ry === 0) {
    if (rx === 0 && ry === 0) return insideRect(center, rect);
    const a = rx === 0 ? [center[0], center[1] - ry] : [center[0] - rx, center[1]];
    const b = rx === 0 ? [center[0], center[1] + ry] : [center[0] + rx, center[1]];
    a.splice(0, 2, ...rotatePoint(a, center, element.angle));
    b.splice(0, 2, ...rotatePoint(b, center, element.angle));
    return segmentHitsRect(a, b, rect);
  }

  // Closest point in the axis-aligned marquee, measured in the ellipse's frame.
  const corners = rectCorners(rect).map((point) => rotatePoint(point, center, -element.angle));
  const polygonHasCenter = polygonContains([center[0], center[1]], corners);
  if (polygonHasCenter) return true;
  for (const point of corners) {
    const dx = (point[0] - center[0]) / rx;
    const dy = (point[1] - center[1]) / ry;
    if (dx * dx + dy * dy <= 1 + EPSILON) return true;
  }
  const ellipsePoint = (t) => [center[0] + rx * Math.cos(t), center[1] + ry * Math.sin(t)];
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % corners.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const A = dx * dx / (rx * rx) + dy * dy / (ry * ry);
    if (A <= EPSILON) continue;
    const B = 2 * ((a[0] - center[0]) * dx / (rx * rx) + (a[1] - center[1]) * dy / (ry * ry));
    const C = (a[0] - center[0]) ** 2 / (rx * rx) + (a[1] - center[1]) ** 2 / (ry * ry) - 1;
    const discriminant = B * B - 4 * A * C;
    if (discriminant < -EPSILON) continue;
    const root = Math.sqrt(Math.max(0, discriminant));
    for (const u of [(-B - root) / (2 * A), (-B + root) / (2 * A)]) {
      if (u >= -EPSILON && u <= 1 + EPSILON) return true;
    }
  }
  return false;
}

function geometry(element) {
  if (element.type === 'line' || element.type === 'arrow' || element.type === 'freedraw') {
    if (!Array.isArray(element.points) || element.points.length < 2 || element.points.length > MAX_POINTS_PER_ELEMENT ||
        element.points.some((point) => !Array.isArray(point) || point.length !== 2 || !point.every(finite))) {
      throw new RangeError('linear element points must contain 2 to 1024 finite pairs');
    }
    return { kind: 'path', points: element.points.map(([x, y]) => [element.x + x, element.y + y]) };
  }
  if (!['rectangle', 'ellipse', 'diamond', 'text'].includes(element.type) ||
      ![element.x, element.y, element.width, element.height, element.angle].every(finite) ||
      element.width < 0 || element.height < 0) throw new TypeError('unsupported or invalid element geometry');
  if (element.type === 'ellipse') return { kind: 'ellipse', element };
  return { kind: 'polygon', points: boxCorners(element, element.type === 'diamond') };
}

function classify(element, rect) {
  const shape = geometry(element);
  if (shape.kind === 'ellipse') {
    const { center, ex, ey } = ellipseBounds(element);
    const whollyInside = center[0] - ex >= rect.left - EPSILON && center[0] + ex <= rect.right + EPSILON &&
      center[1] - ey >= rect.top - EPSILON && center[1] + ey <= rect.bottom + EPSILON;
    return { inside: whollyInside, intersects: whollyInside || ellipseHitsRect(element, rect) };
  }
  if (shape.kind === 'polygon') {
    const whollyInside = shape.points.every((point) => insideRect(point, rect));
    return { inside: whollyInside, intersects: whollyInside || polygonHitsRect(shape.points, rect) };
  }
  const points = shape.points;
  const whollyInside = points.every((point) => insideRect(point, rect));
  let intersects = whollyInside;
  for (let i = 1; !intersects && i < points.length; i++) intersects = segmentHitsRect(points[i - 1], points[i], rect);
  return { inside: whollyInside, intersects };
}

/**
 * Classify live canonical scene elements against a board-space drag rectangle.
 * `inside` contains wholly enclosed elements; `intersecting` contains partial
 * overlaps and tangencies. Both arrays preserve scene order.
 */
export function selectMarquee(scene, first, second) {
  if (!Array.isArray(scene)) throw new TypeError('scene must be an array');
  if (scene.length > MAX_SCENE_ELEMENTS) throw new RangeError('scene exceeds 10000 elements');
  const rect = normalizedRect(first, second);
  const inside = [];
  const intersecting = [];
  for (const element of scene) {
    if (!element || typeof element !== 'object') throw new TypeError('scene elements must be objects');
    if (element.isDeleted) continue;
    const result = classify(element, rect);
    if (result.inside) inside.push(element.id);
    else if (result.intersects) intersecting.push(element.id);
  }
  return { inside, intersecting };
}

export const MARQUEE_LIMITS = Object.freeze({ sceneElements: MAX_SCENE_ELEMENTS, pointsPerElement: MAX_POINTS_PER_ELEMENT });
