import {scenePointAtClientAnchor} from './viewport-roundtrip.mjs';

const FULL_TURN = 2 * Math.PI;

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function validPoint(value) {
  return value !== null && typeof value === 'object' && finite(value.x) && finite(value.y);
}

function shortestSignedChange(from, to) {
  let change = ((to - from + Math.PI) % FULL_TURN + FULL_TURN) % FULL_TURN - Math.PI;
  // The exactly opposite direction has two equally short interpretations. Choose +pi.
  if (change === -Math.PI) change = Math.PI;
  return change;
}

/**
 * Accumulate a tentative pointer angle around an explicit scene-space pivot.
 * Each ordered sample is mapped with scenePointAtClientAnchor. Samples at or
 * inside deadZone scene units from the pivot are ignored and clear the angular
 * baseline, so the first stable sample after leaving the zone only rebases.
 *
 * Positive changes follow atan2 in the scene coordinate system (clockwise when
 * scene y increases downward). At an exact half turn, either sign is equally
 * short; this fixture consistently chooses +pi. This proposes an angle only:
 * it does not choose a pivot, transform elements, or emit an operation.
 */
export function proposeRotationTracking(input = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new RangeError('input must be an object');
  }

  if (input.cancelled === true) {
    return {status: 'cancelled', tentative: false, angleRadians: null,
      stableSamples: 0, suppressedSamples: 0};
  }

  const {pivot, deadZone, samples} = input;
  if (!validPoint(pivot)) throw new RangeError('pivot must contain finite x and y coordinates');
  if (!finite(deadZone) || deadZone < 0) {
    throw new RangeError('deadZone must be a finite nonnegative scene-space distance');
  }
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new RangeError('samples must be a nonempty ordered array');
  }

  let accumulated = 0;
  let previousAngle = null;
  let stableSamples = 0;
  let suppressedSamples = 0;

  for (const sample of samples) {
    let scenePoint;
    try {
      scenePoint = scenePointAtClientAnchor(sample);
    } catch (error) {
      if (error instanceof RangeError) throw error;
      throw new RangeError('each sample must be a valid viewport observation');
    }

    const dx = scenePoint.x - pivot.x;
    const dy = scenePoint.y - pivot.y;
    const radius = Math.hypot(dx, dy);
    if (!finite(radius)) throw new RangeError('sample distance from pivot must be finite');
    if (radius <= deadZone) {
      previousAngle = null;
      suppressedSamples += 1;
      continue;
    }

    const angle = Math.atan2(dy, dx);
    if (previousAngle !== null) accumulated += shortestSignedChange(previousAngle, angle);
    previousAngle = angle;
    stableSamples += 1;
  }

  return {
    status: previousAngle === null ? 'dead-zone' : 'tracking',
    tentative: true,
    angleRadians: accumulated,
    stableSamples,
    suppressedSamples,
  };
}
