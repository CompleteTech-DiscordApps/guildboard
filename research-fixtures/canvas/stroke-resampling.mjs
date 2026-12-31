const DEFAULT_MAX_INPUT_POINTS = 100_000;
const DEFAULT_MAX_SAMPLES = 100_000;

/** Resample confirmed {x, y} points at fixed arc-length intervals. */
export function resampleConfirmedStroke(points, spacing, options = {}) {
  if (!Array.isArray(points) || points.length === 0) {
    throw new TypeError('stroke points must be a non-empty array');
  }
  if (!Number.isFinite(spacing) || spacing <= 0) {
    throw new RangeError('spacing must be a finite positive number');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('limits must be an object');
  }

  const maxInputPoints = options.maxInputPoints ?? DEFAULT_MAX_INPUT_POINTS;
  const maxSamples = options.maxSamples ?? DEFAULT_MAX_SAMPLES;
  if (!Number.isSafeInteger(maxInputPoints) || maxInputPoints < 1 ||
      !Number.isSafeInteger(maxSamples) || maxSamples < 1) {
    throw new RangeError('limits must be positive safe integers');
  }
  if (points.length > maxInputPoints) {
    throw new RangeError('input point limit exceeded');
  }

  const cleanPoints = points.map((point) => {
    if (!point || typeof point !== 'object' || Array.isArray(point) ||
        !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      throw new TypeError('each stroke point must have finite x and y coordinates');
    }
    return { x: point.x, y: point.y };
  });

  const lengths = [];
  let totalLength = 0;
  for (let index = 1; index < cleanPoints.length; index += 1) {
    const start = cleanPoints[index - 1];
    const end = cleanPoints[index];
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    if (!Number.isFinite(length)) {
      throw new RangeError('stroke segment length is not finite');
    }
    lengths.push(length);
    totalLength += length;
    if (!Number.isFinite(totalLength)) {
      throw new RangeError('stroke length is not finite');
    }
  }

  const requiredSamples = totalLength === 0 ? 1 : Math.ceil(totalLength / spacing) + 1;
  if (!Number.isSafeInteger(requiredSamples) || requiredSamples > maxSamples) {
    throw new RangeError('generated sample limit exceeded');
  }

  const result = [{ ...cleanPoints[0] }];
  if (totalLength === 0) return result;

  let distanceToNextSample = spacing;
  for (let index = 0; index < lengths.length; index += 1) {
    const length = lengths[index];
    if (length === 0) continue;

    const start = cleanPoints[index];
    const end = cleanPoints[index + 1];
    let offset = distanceToNextSample;
    while (offset <= length) {
      const fraction = offset / length;
      result.push(offset === length
        ? { ...end }
        : {
            x: start.x + (end.x - start.x) * fraction,
            y: start.y + (end.y - start.y) * fraction,
          });
      if (result.length > maxSamples) {
        throw new RangeError('generated sample limit exceeded');
      }
      offset += spacing;
    }
    distanceToNextSample = offset - length;
  }

  const last = cleanPoints.at(-1);
  const sampledLast = result.at(-1);
  if (sampledLast.x !== last.x || sampledLast.y !== last.y) {
    result.push({ ...last });
  }
  return result;
}
