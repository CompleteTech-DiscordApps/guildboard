const MAX_DELTA_PIXELS = 1_000_000;
const MAX_PAN_SCENE_UNITS = 1_000_000;
const ZOOM_STEPS_PER_OCTAVE = 300;

const finite = value => typeof value === 'number' && Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * Purely normalize one synthetic wheel input into a viewport proposal.
 * Pointer and frameOffset use the same client-pixel coordinate space;
 * viewport scroll values use board-space coordinates.
 */
export function normalizeWheelNavigation({
  event,
  viewport,
  lineHeight,
  pointer,
  frameOffset = {x: 0, y: 0},
  zoomBounds,
  action,
  targetIsCanvas,
} = {}) {
  if (targetIsCanvas !== true || !['pan', 'zoom'].includes(action) ||
      event === null || typeof event !== 'object' ||
      viewport === null || typeof viewport !== 'object' ||
      pointer === null || typeof pointer !== 'object' ||
      frameOffset === null || typeof frameOffset !== 'object' ||
      zoomBounds === null || typeof zoomBounds !== 'object') return {handled: false};

  const {width, height, scrollX, scrollY, zoom} = viewport;
  const {deltaX, deltaY, deltaMode} = event;
  const {min, max} = zoomBounds;
  if (![width, height, scrollX, scrollY, zoom, lineHeight,
    pointer.x, pointer.y, frameOffset.x, frameOffset.y,
    deltaX, deltaY, min, max].every(finite) ||
      width <= 0 || height <= 0 || lineHeight <= 0 || zoom <= 0 ||
      min <= 0 || max < min || zoom < min || zoom > max ||
      ![0, 1, 2].includes(deltaMode)) return {handled: false};

  const unit = deltaMode === 1 ? lineHeight : 1;
  const xPixels = clamp(deltaX * (deltaMode === 2 ? width : unit), -MAX_DELTA_PIXELS, MAX_DELTA_PIXELS);
  const yPixels = clamp(deltaY * (deltaMode === 2 ? height : unit), -MAX_DELTA_PIXELS, MAX_DELTA_PIXELS);
  if (action === 'pan') {
    const nextScrollX = scrollX - clamp(xPixels / zoom, -MAX_PAN_SCENE_UNITS, MAX_PAN_SCENE_UNITS);
    const nextScrollY = scrollY - clamp(yPixels / zoom, -MAX_PAN_SCENE_UNITS, MAX_PAN_SCENE_UNITS);
    if (!finite(nextScrollX) || !finite(nextScrollY)) return {handled: false};
    return {handled: true, action, viewport: {...viewport, scrollX: nextScrollX, scrollY: nextScrollY}};
  }

  const pointerX = pointer.x - frameOffset.x;
  const pointerY = pointer.y - frameOffset.y;
  const anchorX = pointerX / zoom - scrollX;
  const anchorY = pointerY / zoom - scrollY;
  if (![pointerX, pointerY, anchorX, anchorY].every(finite)) return {handled: false};

  const logMin = Math.log(min);
  const logMax = Math.log(max);
  const nextZoom = clamp(Math.exp(clamp(Math.log(zoom) - yPixels * Math.LN2 / ZOOM_STEPS_PER_OCTAVE, logMin, logMax)), min, max);
  const nextScrollX = pointerX / nextZoom - anchorX;
  const nextScrollY = pointerY / nextZoom - anchorY;
  if (![nextZoom, nextScrollX, nextScrollY].every(finite)) return {handled: false};
  return {handled: true, action, viewport: {...viewport, scrollX: nextScrollX, scrollY: nextScrollY, zoom: nextZoom}};
}
