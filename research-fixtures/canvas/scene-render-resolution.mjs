const MAX_SAFE = Number.MAX_SAFE_INTEGER;

function validateObservation(observation, name) {
  if (!observation || typeof observation !== 'object' || Array.isArray(observation)) {
    throw new TypeError(`${name} must be an object`);
  }
  const { cssWidth, cssHeight, pixelRatio, layerCount, bytesPerPixel } = observation;
  if (!Number.isFinite(cssWidth) || cssWidth < 0 ||
      !Number.isFinite(cssHeight) || cssHeight < 0 ||
      !Number.isFinite(pixelRatio) || pixelRatio <= 0 ||
      !Number.isSafeInteger(layerCount) || layerCount < 1 ||
      !Number.isSafeInteger(bytesPerPixel) || bytesPerPixel < 1) {
    throw new TypeError(`${name} has invalid dimensions or allocation factors`);
  }
}

function checkedMultiply(left, right, label) {
  if (left !== 0 && right > Math.floor(MAX_SAFE / left)) {
    throw new RangeError(`${label} exceeds safe integer precision`);
  }
  return left * right;
}

function backingDimension(cssPixels, pixelRatio, label) {
  const scaled = cssPixels * pixelRatio;
  if (!Number.isFinite(scaled) || scaled > MAX_SAFE) {
    throw new RangeError(`${label} exceeds safe integer precision`);
  }
  const rounded = Math.ceil(scaled);
  if (!Number.isSafeInteger(rounded)) {
    throw new RangeError(`${label} exceeds safe integer precision`);
  }
  return rounded;
}

function allocationFor(observation, name) {
  validateObservation(observation, name);
  const backingWidth = backingDimension(observation.cssWidth, observation.pixelRatio, `${name} width`);
  const backingHeight = backingDimension(observation.cssHeight, observation.pixelRatio, `${name} height`);
  const pixelsPerLayer = checkedMultiply(backingWidth, backingHeight, `${name} pixel count`);
  const bytesPerLayer = checkedMultiply(pixelsPerLayer, observation.bytesPerPixel, `${name} layer bytes`);
  const allocationBytes = checkedMultiply(bytesPerLayer, observation.layerCount, `${name} allocation`);
  return { backingWidth, backingHeight, bytesPerLayer, allocationBytes };
}

/**
 * Estimate CPU backing-store demand from observed CSS size and explicit format
 * inputs. Dimensions round upward; the result is a planning estimate, not a
 * measurement of browser or GPU memory.
 */
export function estimateCanvasBackingStoreDemand(observation) {
  const current = allocationFor(observation, 'current observation');
  let retainedPreviousBytes = 0;
  if (observation.previous !== undefined && observation.previous !== null) {
    retainedPreviousBytes = allocationFor(observation.previous, 'previous observation').allocationBytes;
  }

  const resizePeakBytes = current.allocationBytes + retainedPreviousBytes;
  if (!Number.isSafeInteger(resizePeakBytes)) {
    throw new RangeError('resize peak exceeds safe integer precision');
  }

  const ceiling = observation.allocationCeilingBytes;
  if (ceiling !== undefined && ceiling !== null &&
      (!Number.isSafeInteger(ceiling) || ceiling < 0)) {
    throw new TypeError('allocationCeilingBytes must be a nonnegative safe integer');
  }
  const allocationCeilingBytes = ceiling ?? null;

  return {
    ...current,
    retainedPreviousBytes,
    resizePeakBytes,
    allocationCeilingBytes,
    cleanWouldExceedCeiling: allocationCeilingBytes !== null &&
      current.allocationBytes > allocationCeilingBytes,
    resizeWouldExceedCeiling: allocationCeilingBytes !== null &&
      resizePeakBytes > allocationCeilingBytes,
  };
}
