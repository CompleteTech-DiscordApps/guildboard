function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function point(value) {
  return value !== null && typeof value === 'object' && finite(value.x) && finite(value.y);
}

function rect(value) {
  return value !== null && typeof value === 'object' && finite(value.x) && finite(value.y) &&
    finite(value.width) && finite(value.height) && value.width > 0 && value.height > 0;
}

function pressure(position, low, high, activationDistance) {
  const fromLow = Math.max(0, Math.min(1, (activationDistance - (position - low)) / activationDistance));
  const fromHigh = Math.max(0, Math.min(1, (activationDistance - (high - position)) / activationDistance));
  // Subtracting opposing weights handles overlapping zones symmetrically.
  return fromLow - fromHigh;
}

/**
 * Propose one bounded edge-pan sample without mutating editor or drag state.
 * Bounds and pointer are client pixels. `maxSpeedPxPerSecond` is apparent
 * client-space speed; scroll delta and scenePointer are scene-space values,
 * using client = bounds.origin + (scene + scroll) * zoom. Elapsed time is
 * capped by maxElapsedMs so a suspended tab cannot cause an unbounded jump.
 * Returning null stops this sample for invalid time, cancellation, hidden
 * viewport, or lost pointer capture. Callers choose their own timer cadence.
 */
export function proposeEdgePan(input = {}) {
  if (input === null || typeof input !== 'object') return null;
  const {pointer, bounds, viewport, zoom, time, previousTime, limits} = input;
  if (!point(pointer) || !rect(bounds) || viewport === null || typeof viewport !== 'object' ||
      !point({x: viewport.scrollX, y: viewport.scrollY}) ||
      !finite(zoom) || zoom <= 0 || !finite(time) || !finite(previousTime) || time <= previousTime ||
      limits === null || typeof limits !== 'object' ||
      !finite(limits.activationDistancePx) || limits.activationDistancePx <= 0 ||
      !finite(limits.maxSpeedPxPerSecond) || limits.maxSpeedPxPerSecond <= 0 ||
      !finite(limits.maxElapsedMs) || limits.maxElapsedMs <= 0 ||
      input.cancelled === true || input.visible === false || input.captured === false) return null;

  const elapsedMs = time - previousTime;
  const appliedElapsedMs = Math.min(elapsedMs, limits.maxElapsedMs);
  const xPressure = pressure(pointer.x, bounds.x, bounds.x + bounds.width, limits.activationDistancePx);
  const yPressure = pressure(pointer.y, bounds.y, bounds.y + bounds.height, limits.activationDistancePx);
  const scale = limits.maxSpeedPxPerSecond * appliedElapsedMs / 1000 / zoom;
  const delta = {x: xPressure * scale, y: yPressure * scale};
  const scenePointer = {
    x: (pointer.x - bounds.x) / zoom - (viewport.scrollX + delta.x),
    y: (pointer.y - bounds.y) / zoom - (viewport.scrollY + delta.y),
  };
  if (!point(delta) || !point(scenePointer)) return null;
  return {delta, scenePointer, elapsedMs, appliedElapsedMs, xPressure, yPressure};
}
