const finitePositive = (value) => Number.isFinite(value) && value > 0;

function invalid(reason) {
  return { ok: false, error: reason };
}

/**
 * Compute centered, aspect-preserving placement for already validated image
 * dimensions. This is geometry only: it does not decode bytes or retain an
 * asset identity. Each call returns an independent placement and pixel mapping.
 */
export function placeImageInScene(image, available, maxScale) {
  if (
    image === null || typeof image !== "object" ||
    !Number.isSafeInteger(image.width) || image.width <= 0 ||
    !Number.isSafeInteger(image.height) || image.height <= 0
  ) return invalid("INVALID_IMAGE_DIMENSIONS");

  if (
    available === null || typeof available !== "object" ||
    !Number.isFinite(available.x) || !Number.isFinite(available.y) ||
    !finitePositive(available.width) || !finitePositive(available.height)
  ) return invalid("INVALID_AVAILABLE_RECTANGLE");

  if (!finitePositive(maxScale)) return invalid("INVALID_SCALE_CEILING");

  const right = available.x + available.width;
  const bottom = available.y + available.height;
  if (!Number.isFinite(right) || !Number.isFinite(bottom)) {
    return invalid("ARITHMETIC_OVERFLOW");
  }

  const scale = Math.min(
    available.width / image.width,
    available.height / image.height,
    maxScale,
  );
  const width = image.width * scale;
  const height = image.height * scale;
  const x = available.x + (available.width - width) / 2;
  const y = available.y + (available.height - height) / 2;
  const placedRight = x + width;
  const placedBottom = y + height;

  if (
    !finitePositive(scale) || !finitePositive(width) || !finitePositive(height) ||
    !Number.isFinite(x) || !Number.isFinite(y) ||
    !Number.isFinite(placedRight) || !Number.isFinite(placedBottom)
  ) return invalid("ARITHMETIC_OVERFLOW");

  return {
    ok: true,
    placement: { x, y, width, height, scale },
    pixelsToScene(point) {
      if (point === null || typeof point !== "object" ||
          !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        return invalid("INVALID_POINT");
      }
      const mapped = { x: x + point.x * scale, y: y + point.y * scale };
      return Number.isFinite(mapped.x) && Number.isFinite(mapped.y)
        ? { ok: true, point: mapped }
        : invalid("ARITHMETIC_OVERFLOW");
    },
    sceneToPixels(point) {
      if (point === null || typeof point !== "object" ||
          !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        return invalid("INVALID_POINT");
      }
      const mapped = { x: (point.x - x) / scale, y: (point.y - y) / scale };
      return Number.isFinite(mapped.x) && Number.isFinite(mapped.y)
        ? { ok: true, point: mapped }
        : invalid("ARITHMETIC_OVERFLOW");
    },
  };
}
