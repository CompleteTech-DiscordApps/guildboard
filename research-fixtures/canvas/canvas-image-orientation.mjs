import { placeImageInScene } from "./scene-image-aspect.mjs";

const invalid = (error) => ({ ok: false, error });

function finitePoint(point) {
  return Number.isFinite(point?.x) && Number.isFinite(point?.y);
}

/**
 * Synthetic orientation metadata only. Width, height and sample coordinates
 * describe the supplied pixels. Set pixelState to "raw" to apply the EXIF
 * orientation (1–8), or "normalized" if a decoder already applied it.
 *
 * Coordinates increase right and down from the top-left outer edge.
 * pixelsToScene and sceneToPixels use continuous coordinates including both
 * outer edges. pixelCenterToScene takes zero-based integer pixel indices.
 */
export function placeOrientedImageInScene(image, available, maxScale) {
  if (!image || typeof image !== "object" || Array.isArray(image)) {
    return invalid("INVALID_IMAGE_DIMENSIONS");
  }
  const { width, height, pixelState, orientation } = image;
  if (pixelState !== "raw" && pixelState !== "normalized") {
    return invalid("INVALID_PIXEL_STATE");
  }
  if (!Number.isInteger(orientation) || orientation < 1 || orientation > 8) {
    return invalid("INVALID_ORIENTATION");
  }

  // Transpose first for 5–8, then reflect in the displayed coordinate system.
  const tag = pixelState === "raw" ? orientation : 1;
  const transpose = tag >= 5;
  const flipX = [2, 3, 6, 7].includes(tag);
  const flipY = [3, 4, 7, 8].includes(tag);
  const display = transpose ? { width: height, height: width } : { width, height };
  const scene = placeImageInScene(display, available, maxScale);
  if (!scene.ok) return scene;

  const { placement } = scene;
  const { x: left, y: top } = placement;
  const right = left + placement.width;
  const bottom = top + placement.height;

  // A finite rectangle can still lose a half-pixel at a large scene origin.
  const { scale } = placement;
  if (
    left + 0.5 * scale <= left || top + 0.5 * scale <= top ||
    left + (display.width - 0.5) * scale >= right ||
    top + (display.height - 0.5) * scale >= bottom
  ) return invalid("ARITHMETIC_OVERFLOW");

  function reflect(x, y) {
    return { x: flipX ? display.width - x : x, y: flipY ? display.height - y : y };
  }

  function pixelsToScene(point) {
    if (!finitePoint(point)) return invalid("INVALID_POINT");
    const { x, y } = point;
    if (x < 0 || x > width || y < 0 || y > height) return invalid("OUT_OF_BOUNDS");
    return scene.pixelsToScene(transpose ? reflect(y, x) : reflect(x, y));
  }

  function pixelCenterToScene(index) {
    if (!Number.isSafeInteger(index?.x) || !Number.isSafeInteger(index?.y)) {
      return invalid("INVALID_POINT");
    }
    const { x, y } = index;
    if (x < 0 || x >= width || y < 0 || y >= height) return invalid("OUT_OF_BOUNDS");
    return pixelsToScene({ x: x + 0.5, y: y + 0.5 });
  }

  function sceneToPixels(point) {
    if (!finitePoint(point)) return invalid("INVALID_POINT");
    const { x, y } = point;
    if (x < left || x > right || y < top || y > bottom) return invalid("OUT_OF_BOUNDS");
    const mapped = scene.sceneToPixels(point);
    if (!mapped.ok) return mapped;

    // Preserve exact outer edges despite rounding in subtraction and division.
    // Undo reflections before transposing back to the supplied pixel grid.
    const source = reflect(
      x === right ? display.width : mapped.point.x,
      y === bottom ? display.height : mapped.point.y,
    );
    return { ok: true, point: transpose ? { x: source.y, y: source.x } : source };
  }

  return { ok: true, placement, pixelsToScene, pixelCenterToScene, sceneToPixels };
}
