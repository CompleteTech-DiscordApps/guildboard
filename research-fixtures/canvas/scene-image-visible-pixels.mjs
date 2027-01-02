import { placeImageInScene } from './scene-image-aspect.mjs';

/**
 * Return the conservative integer source-pixel rectangle visible through an
 * axis-aligned scene viewport. `available` and `maxScale` are passed through
 * to placeImageInScene; rotation is in radians around the placed image center.
 * No asset bytes are read or decoded.
 */
export function computeVisibleImagePixels({
  image,
  available,
  maxScale,
  viewport,
  rotation = 0,
} = {}) {
  if (!isRect(viewport) || viewport.width <= 0 || viewport.height <= 0 ||
      !Number.isFinite(viewport.x + viewport.width) ||
      !Number.isFinite(viewport.y + viewport.height)) {
    return invalid('INVALID_VIEWPORT');
  }
  if (!Number.isFinite(rotation)) return invalid('INVALID_ROTATION');

  const placed = placeImageInScene(image, available, maxScale);
  if (!placed.ok) return placed;
  const { x, y, width, height } = placed.placement;
  const center = { x: x + width / 2, y: y + height / 2 };
  if (!Number.isFinite(center.x) || !Number.isFinite(center.y)) {
    return invalid('ARITHMETIC_OVERFLOW');
  }

  const corners = [
    { x, y }, { x: x + width, y },
    { x: x + width, y: y + height }, { x, y: y + height },
  ].map((point) => rotate(point, center, rotation));
  if (corners.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
    return invalid('ARITHMETIC_OVERFLOW');
  }

  const clipped = clipPolygon(corners, viewport);
  if (clipped.length < 3 || polygonArea(clipped) <= 0) {
    return { ok: true, visible: false, sourceRect: null, placement: placed.placement };
  }

  const sourcePoints = clipped.map((point) => {
    const unrotated = rotate(point, center, -rotation);
    return placed.sceneToPixels(unrotated);
  });
  if (sourcePoints.some((result) => !result.ok)) return invalid('ARITHMETIC_OVERFLOW');

  const xs = sourcePoints.map(({ point }) => point.x);
  const ys = sourcePoints.map(({ point }) => point.y);
  const left = clamp(Math.floor(Math.min(...xs)), 0, image.width);
  const top = clamp(Math.floor(Math.min(...ys)), 0, image.height);
  const right = clamp(Math.ceil(Math.max(...xs)), 0, image.width);
  const bottom = clamp(Math.ceil(Math.max(...ys)), 0, image.height);
  if (right <= left || bottom <= top) {
    return { ok: true, visible: false, sourceRect: null, placement: placed.placement };
  }
  return {
    ok: true,
    visible: true,
    sourceRect: { x: left, y: top, width: right - left, height: bottom - top },
    placement: placed.placement,
  };
}

function invalid(error) { return { ok: false, error }; }

function isRect(rect) {
  return rect !== null && typeof rect === 'object' && !Array.isArray(rect) &&
    [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) &&
    rect.width >= 0 && rect.height >= 0;
}

function rotate(point, center, angle) {
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  };
}

function clipPolygon(polygon, rect) {
  const edges = [
    { inside: (p) => p.x >= rect.x, cross: (a, b) => intersectX(a, b, rect.x) },
    { inside: (p) => p.x <= rect.x + rect.width, cross: (a, b) => intersectX(a, b, rect.x + rect.width) },
    { inside: (p) => p.y >= rect.y, cross: (a, b) => intersectY(a, b, rect.y) },
    { inside: (p) => p.y <= rect.y + rect.height, cross: (a, b) => intersectY(a, b, rect.y + rect.height) },
  ];
  let output = polygon;
  for (const edge of edges) {
    const input = output;
    output = [];
    if (input.length === 0) break;
    let previous = input[input.length - 1];
    let previousInside = edge.inside(previous);
    for (const current of input) {
      const currentInside = edge.inside(current);
      if (currentInside !== previousInside) output.push(edge.cross(previous, current));
      if (currentInside) output.push(current);
      previous = current;
      previousInside = currentInside;
    }
  }
  return output;
}

function intersectX(a, b, x) {
  const t = (x - a.x) / (b.x - a.x);
  return { x, y: a.y + t * (b.y - a.y) };
}

function intersectY(a, b, y) {
  const t = (y - a.y) / (b.y - a.y);
  return { x: a.x + t * (b.x - a.x), y };
}

function polygonArea(points) {
  let twiceArea = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    twiceArea += a.x * b.y - b.x * a.y;
  }
  return Math.abs(twiceArea) / 2;
}

function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
