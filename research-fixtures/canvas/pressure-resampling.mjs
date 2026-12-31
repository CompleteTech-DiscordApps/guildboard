const DEFAULT_MAX_INPUT_SAMPLES = 10_000;
const DEFAULT_MAX_OUTPUT_POINTS = 100_000;
const DEFAULT_MAX_TOTAL_INPUT_SAMPLES = 100_000;
const DEFAULT_MAX_COORDINATE = 1_000_000_000;

function positiveFinite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive finite number`);
  }
  return value;
}

function positiveSafeInteger(value, name) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive safe integer`);
  }
  return value;
}

function normalizeSample(value, maxCoordinate) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('samples must be objects');
  }
  const {x, y} = value;
  const pressure = value.pressure ?? null;
  if (typeof x !== 'number' || !Number.isFinite(x) || Math.abs(x) > maxCoordinate ||
      typeof y !== 'number' || !Number.isFinite(y) || Math.abs(y) > maxCoordinate) {
    throw new RangeError('sample coordinates must be finite and within maxCoordinate');
  }
  if (pressure !== null && (typeof pressure !== 'number' || !Number.isFinite(pressure) ||
      pressure < 0 || pressure > 1)) {
    throw new RangeError('pressure must be unavailable or between zero and one');
  }
  return {x, y, pressure};
}

function distanceBetween(a, b) {
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  if (!Number.isFinite(distance)) throw new RangeError('sample distance overflow');
  return distance;
}

function sameSample(a, b) {
  return a !== null && a.x === b.x && a.y === b.y && a.pressure === b.pressure;
}

function interpolatedSample(a, b, distance, segmentLength) {
  const ratio = distance / segmentLength;
  const pressure = a.pressure !== null && b.pressure !== null
    ? a.pressure + (b.pressure - a.pressure) * ratio
    : null;
  const result = {
    x: a.x + (b.x - a.x) * ratio,
    y: a.y + (b.y - a.y) * ratio,
    pressure,
  };
  if (!Number.isFinite(result.x) || !Number.isFinite(result.y) ||
      (pressure !== null && !Number.isFinite(pressure))) {
    throw new RangeError('interpolated sample overflow');
  }
  return result;
}

function advanceResidual(residual, length, spacing) {
  const firstDistance = spacing - residual;
  if (length < firstDistance) return {count: 0, residual: residual + length};
  const count = Math.floor((length - firstDistance) / spacing) + 1;
  if (!Number.isSafeInteger(count)) throw new RangeError('resampled point count overflow');
  const consumed = firstDistance + (count - 1) * spacing;
  let nextResidual = length - consumed;
  if (nextResidual < 0 && nextResidual > -spacing * Number.EPSILON * 8) nextResidual = 0;
  if (!Number.isFinite(nextResidual) || nextResidual < 0 || nextResidual >= spacing) {
    throw new RangeError('resampling distance overflow');
  }
  return {count, residual: nextResidual};
}

/**
 * Incrementally resample a bounded sequence of recorded scene points. `push`
 * emits only spacing points and explicit stationary pressure changes; `finish`
 * retains the recorded terminal point. The caller owns returned arrays.
 */
export function createPressureResampler({
  spacing,
  maxInputSamples = DEFAULT_MAX_INPUT_SAMPLES,
  maxTotalInputSamples = DEFAULT_MAX_TOTAL_INPUT_SAMPLES,
  maxOutputPoints = DEFAULT_MAX_OUTPUT_POINTS,
  maxCoordinate = DEFAULT_MAX_COORDINATE,
} = {}) {
  positiveFinite(spacing, 'spacing');
  positiveSafeInteger(maxInputSamples, 'maxInputSamples');
  positiveSafeInteger(maxTotalInputSamples, 'maxTotalInputSamples');
  positiveSafeInteger(maxOutputPoints, 'maxOutputPoints');
  positiveFinite(maxCoordinate, 'maxCoordinate');

  let lastInput = null;
  let lastOutput = null;
  let residual = 0;
  let totalOutput = 0;
  let totalInput = 0;
  let finished = false;

  function push(samples) {
    if (finished) throw new Error('resampler is already finished');
    if (!Array.isArray(samples)) throw new TypeError('samples must be an array');
    if (samples.length > maxInputSamples) throw new RangeError('input batch exceeds maxInputSamples');
    if (samples.length > maxTotalInputSamples - totalInput) {
      throw new RangeError('resampled trace exceeds maxTotalInputSamples');
    }
    const normalized = samples.map(sample => normalizeSample(sample, maxCoordinate));
    if (normalized.length === 0) return [];

    let count = lastInput === null ? 1 : 0;
    let simulatedResidual = residual;
    let previous = lastInput;
    for (const current of normalized) {
      if (previous === null) {
        previous = current;
        continue;
      }
      const length = distanceBetween(previous, current);
      if (length === 0) {
        if (!sameSample(previous, current)) count += 1;
      } else {
        const advanced = advanceResidual(simulatedResidual, length, spacing);
        count += advanced.count;
        simulatedResidual = advanced.residual;
      }
      if (count > maxOutputPoints - totalOutput) {
        throw new RangeError('resampled trace exceeds maxOutputPoints');
      }
      previous = current;
    }
    if (count > maxOutputPoints - totalOutput) {
      throw new RangeError('resampled trace exceeds maxOutputPoints');
    }

    const output = [];
    previous = lastInput;
    let nextResidual = residual;
    for (const current of normalized) {
      if (previous === null) {
        output.push({...current});
        lastOutput = current;
        previous = current;
        continue;
      }
      const length = distanceBetween(previous, current);
      if (length === 0) {
        if (!sameSample(previous, current)) {
          output.push({...current});
          lastOutput = current;
        }
      } else {
        const advanced = advanceResidual(nextResidual, length, spacing);
        const firstDistance = spacing - nextResidual;
        for (let index = 0; index < advanced.count; index += 1) {
          const point = interpolatedSample(previous, current,
            firstDistance + index * spacing, length);
          output.push(point);
          lastOutput = point;
        }
        nextResidual = advanced.residual;
      }
      previous = current;
    }
    lastInput = normalized.at(-1);
    residual = nextResidual;
    totalInput += normalized.length;
    totalOutput += output.length;
    return output;
  }

  function finish() {
    if (finished) return [];
    if (lastInput !== null && !sameSample(lastInput, lastOutput) &&
        totalOutput >= maxOutputPoints) {
      throw new RangeError('resampled trace exceeds maxOutputPoints');
    }
    finished = true;
    if (lastInput === null || sameSample(lastInput, lastOutput)) return [];
    lastOutput = lastInput;
    totalOutput += 1;
    return [{...lastInput}];
  }

  return Object.freeze({push, finish});
}

export function resamplePressure(samples, spacing, options = {}) {
  const resampler = createPressureResampler({spacing, ...options});
  return [...resampler.push(samples), ...resampler.finish()];
}
