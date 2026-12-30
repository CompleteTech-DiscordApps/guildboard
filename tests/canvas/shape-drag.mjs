import { ELEMENT_LIMITS_V1, validateElementV1 } from '../../packages/contracts/src/element.ts';

const SHAPE_TYPES = new Set(['rectangle', 'diamond', 'ellipse']);
const withinCoordinateLimit = value =>
  Number.isFinite(value) && Math.abs(value) <= ELEMENT_LIMITS_V1.coordinate;
const point = value =>
  Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);

/** Return an immutable candidate for one pointer update, measured from the original anchor. */
export function createShapeDragPreview(template, anchor, endpoint) {
  if (
    !template ||
    !SHAPE_TYPES.has(template.type) ||
    !point(anchor) ||
    !point(endpoint)
  ) return null;

  const [anchorX, anchorY] = anchor;
  const [endX, endY] = endpoint;
  const x = Math.min(anchorX, endX);
  const y = Math.min(anchorY, endY);
  const width = Math.abs(endX - anchorX);
  const height = Math.abs(endY - anchorY);
  const right = x + width;
  const bottom = y + height;

  if (
    !withinCoordinateLimit(anchorX) ||
    !withinCoordinateLimit(anchorY) ||
    !withinCoordinateLimit(endX) ||
    !withinCoordinateLimit(endY) ||
    !withinCoordinateLimit(x) ||
    !withinCoordinateLimit(y) ||
    !withinCoordinateLimit(right) ||
    !withinCoordinateLimit(bottom) ||
    width > ELEMENT_LIMITS_V1.coordinate ||
    height > ELEMENT_LIMITS_V1.coordinate
  ) return null;

  return { ...template, x, y, width, height };
}

/** Finish a drag, honoring cancellation and revalidating the complete candidate. */
export function finishShapeDrag(template, anchor, endpoint, { cancelled = false } = {}) {
  if (cancelled) return null;
  const candidate = createShapeDragPreview(template, anchor, endpoint);
  return candidate && validateElementV1(candidate) ? candidate : null;
}
