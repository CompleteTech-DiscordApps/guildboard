import { validateElementV1 } from '../../packages/contracts/src/element.ts';

const CORNERS = new Set(['top-left', 'top-right', 'bottom-left', 'bottom-right']);
const finitePoint = (point) => point && Number.isFinite(point.x) && Number.isFinite(point.y);

/**
 * Return a validated resize preview for one unbound schema-v1 shape, or null
 * when the sample cannot be represented without reflection or invalid geometry.
 * The input element is never changed; every call derives its result from it.
 */
export function previewResizeHandle(element, corner, pointer, options = {}) {
  if (!validateElementV1(element) ||
      !['rectangle', 'ellipse', 'diamond'].includes(element.type) ||
      element.isDeleted || element.boundTextId !== null ||
      !CORNERS.has(corner) || !finitePoint(pointer) ||
      options === null || typeof options !== 'object' || Array.isArray(options) ||
      (options.preserveAspectRatio !== undefined && typeof options.preserveAspectRatio !== 'boolean')) {
    return null;
  }

  const { x, y, width, height, angle } = element;
  if (width <= 0 || height <= 0) return null;

  const right = corner.endsWith('right');
  const bottom = corner.startsWith('bottom');
  const sx = right ? 1 : -1;
  const sy = bottom ? 1 : -1;
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const dx = pointer.x - centerX;
  const dy = pointer.y - centerY;
  const localX = cosine * dx + sine * dy;
  const localY = -sine * dx + cosine * dy;
  const fixedX = -sx * width / 2;
  const fixedY = -sy * height / 2;
  let nextWidth = sx * (localX - fixedX);
  let nextHeight = sy * (localY - fixedY);

  if (options.preserveAspectRatio) {
    const widthScale = nextWidth / width;
    const heightScale = nextHeight / height;
    const scale = Math.abs(widthScale - 1) >= Math.abs(heightScale - 1)
      ? widthScale
      : heightScale;
    nextWidth = width * scale;
    nextHeight = height * scale;
  }

  if (!Number.isFinite(nextWidth) || !Number.isFinite(nextHeight) ||
      nextWidth <= 0 || nextHeight <= 0) return null;

  const nextCenterLocalX = fixedX + sx * nextWidth / 2;
  const nextCenterLocalY = fixedY + sy * nextHeight / 2;
  const nextCenterX = centerX + cosine * nextCenterLocalX - sine * nextCenterLocalY;
  const nextCenterY = centerY + sine * nextCenterLocalX + cosine * nextCenterLocalY;
  const candidate = {
    ...element,
    x: nextCenterX - nextWidth / 2,
    y: nextCenterY - nextHeight / 2,
    width: nextWidth,
    height: nextHeight,
  };

  if (!validateElementV1(candidate)) return null;
  return candidate;
}
