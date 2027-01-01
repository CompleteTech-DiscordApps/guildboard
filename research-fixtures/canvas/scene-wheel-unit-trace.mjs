const MAX_OBSERVATIONS = 256;
const MAX_DELTA = 1_000_000;
const MAX_DIMENSION = 100_000;
const MAX_LINE_SIZE = 10_000;

const finite = (value) => typeof value === "number" && Number.isFinite(value);
const positiveBounded = (value, limit) => finite(value) && value > 0 && value <= limit;

function invalid(error) {
  return { ok: false, error };
}

function validViewport(width, height) {
  return positiveBounded(width, MAX_DIMENSION) && positiveBounded(height, MAX_DIMENSION);
}

function modifiersOf(value) {
  if (value === undefined) {
    return { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const modifiers = {};
  for (const key of ["altKey", "ctrlKey", "metaKey", "shiftKey"]) {
    if (value[key] !== undefined && typeof value[key] !== "boolean") return null;
    modifiers[key] = value[key] ?? false;
  }
  return modifiers;
}

/**
 * Preview bounded synthetic wheel observations in CSS-pixel displacement.
 * Each wheel observation uses the measurements current at its position in the
 * ordered stream. Modifier state is reported for the caller to route; this
 * helper does not assign shortcuts or editor behavior.
 */
export function previewWheelUnitTrace(source) {
  if (source === null || typeof source !== "object" || Array.isArray(source)) {
    return invalid("INVALID_SOURCE");
  }
  const viewport = source.initialViewport;
  if (viewport !== undefined && (viewport === null || typeof viewport !== "object" ||
      Array.isArray(viewport) || !validViewport(viewport.width, viewport.height))) {
    return invalid("INVALID_VIEWPORT");
  }
  if (!Array.isArray(source.observations) || source.observations.length > MAX_OBSERVATIONS) {
    return invalid("INVALID_OBSERVATIONS");
  }

  let width = viewport?.width;
  let height = viewport?.height;
  let totalX = 0;
  let totalY = 0;
  const steps = [];

  for (let index = 0; index < source.observations.length; index += 1) {
    const observation = source.observations[index];
    if (observation === null || typeof observation !== "object" || Array.isArray(observation)) {
      return invalid("INVALID_OBSERVATION");
    }

    if (observation.type === "resize") {
      if (!validViewport(observation.width, observation.height)) return invalid("INVALID_MEASUREMENT");
      width = observation.width;
      height = observation.height;
      steps.push({ index, type: "resize", viewport: { width, height } });
      continue;
    }

    if (observation.type !== "wheel") return invalid("INVALID_OBSERVATION");
    const { deltaX, deltaY, deltaMode } = observation;
    if (!finite(deltaX) || !finite(deltaY) || Math.abs(deltaX) > MAX_DELTA ||
        Math.abs(deltaY) > MAX_DELTA || ![0, 1, 2].includes(deltaMode)) {
      return invalid("INVALID_WHEEL");
    }

    let xScale = 1;
    let yScale = 1;
    if (deltaMode === 1 && (deltaX !== 0 || deltaY !== 0)) {
      if (observation.lineSize === undefined) return invalid("MISSING_MEASUREMENT");
      if (!positiveBounded(observation.lineSize, MAX_LINE_SIZE)) return invalid("INVALID_MEASUREMENT");
      xScale = observation.lineSize;
      yScale = observation.lineSize;
    } else if (deltaMode === 2) {
      if (deltaX !== 0) {
        if (width === undefined) return invalid("MISSING_MEASUREMENT");
        xScale = width;
      }
      if (deltaY !== 0) {
        if (height === undefined) return invalid("MISSING_MEASUREMENT");
        yScale = height;
      }
    }

    const x = deltaX * xScale;
    const y = deltaY * yScale;
    if (!finite(x) || !finite(y) || !finite(totalX + x) || !finite(totalY + y)) {
      return invalid("INVALID_MEASUREMENT");
    }
    totalX += x;
    totalY += y;

    const modifiers = modifiersOf(observation.modifiers);
    if (modifiers === null) return invalid("INVALID_MODIFIERS");
    steps.push({
      index,
      type: "wheel",
      deltaMode,
      displacement: { x, y },
      viewport: width === undefined ? null : { width, height },
      modifiers,
      modifierGesture: Object.values(modifiers).some(Boolean),
    });
  }

  return {
    ok: true,
    preview: {
      steps,
      displacement: { x: totalX, y: totalY },
      viewport: width === undefined ? null : { width, height },
    },
  };
}
