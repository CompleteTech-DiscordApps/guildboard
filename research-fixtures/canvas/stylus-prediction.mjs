const DEFAULT_MAX_TOTAL_POINTS = 4096;
const DEFAULT_MAX_BATCH_POINTS = 256;

function identityOf({pointerId, gestureGeneration} = {}) {
  if (!Number.isSafeInteger(pointerId) || pointerId < 0) {
    throw new RangeError('pointerId must be a nonnegative safe integer');
  }
  if (!Number.isSafeInteger(gestureGeneration) || gestureGeneration < 1) {
    throw new RangeError('gestureGeneration must be a positive safe integer');
  }
  return {pointerId, gestureGeneration};
}

function normalizeSamples(samples, name, maxBatchPoints) {
  if (!Array.isArray(samples)) throw new TypeError(`${name} must be an array`);
  if (samples.length > maxBatchPoints) {
    throw new RangeError(`${name} exceeds maxBatchPoints`);
  }
  let previousTimestamp = -Infinity;
  return Array.from(samples, sample => {
    if (sample === null || typeof sample !== 'object' || Array.isArray(sample)) {
      throw new TypeError('stylus samples must be objects');
    }
    const {timeStamp, x, y} = sample;
    if (typeof timeStamp !== 'number' || !Number.isFinite(timeStamp) || timeStamp < 0) {
      throw new RangeError('stylus timestamp must be finite and nonnegative');
    }
    if (typeof x !== 'number' || !Number.isFinite(x) ||
        typeof y !== 'number' || !Number.isFinite(y)) {
      throw new RangeError('stylus coordinates must be finite numbers');
    }
    if (timeStamp < previousTimestamp) {
      throw new RangeError('stylus batch timestamps must not move backwards');
    }
    previousTimestamp = timeStamp;
    return {timeStamp, x, y};
  });
}

function immutablePoints(points) {
  return Object.freeze(points.map(point => Object.freeze({...point})));
}

function snapshot(state) {
  return Object.freeze({
    confirmed: immutablePoints(state?.confirmed ?? []),
    preview: immutablePoints(state?.preview ?? []),
  });
}

function emptySnapshot() {
  return Object.freeze({confirmed: Object.freeze([]), preview: Object.freeze([])});
}

/**
 * Keep observed stylus samples and a disposable predicted tail in separate
 * sequences. This pure fixture models gesture identity and lifecycle only;
 * event collection, pressure, smoothing and editor commands belong elsewhere.
 * Point limits apply per gesture; pointer IDs are not globally capped, and
 * generation fences remain after a gesture ends so late batches stay rejected.
 */
export function createStylusPredictionBuffer({
  maxTotalPoints = DEFAULT_MAX_TOTAL_POINTS,
  maxBatchPoints = DEFAULT_MAX_BATCH_POINTS,
} = {}) {
  if (!Number.isSafeInteger(maxTotalPoints) || maxTotalPoints < 1) {
    throw new RangeError('maxTotalPoints must be a positive safe integer');
  }
  if (!Number.isSafeInteger(maxBatchPoints) || maxBatchPoints < 1) {
    throw new RangeError('maxBatchPoints must be a positive safe integer');
  }

  const latestGeneration = new Map();
  const gestures = new Map();
  const keyOf = ({pointerId, gestureGeneration}) => `${pointerId}:${gestureGeneration}`;

  function current(identity) {
    if (latestGeneration.get(identity.pointerId) !== identity.gestureGeneration) return null;
    const state = gestures.get(keyOf(identity));
    return state?.active ? state : null;
  }

  function begin(input) {
    const identity = identityOf(input);
    const previousGeneration = latestGeneration.get(identity.pointerId);
    if (previousGeneration !== undefined && identity.gestureGeneration <= previousGeneration) {
      throw new RangeError('gestureGeneration must increase when a pointer ID is reused');
    }
    if (previousGeneration !== undefined) {
      gestures.delete(keyOf({pointerId: identity.pointerId, gestureGeneration: previousGeneration}));
    }
    latestGeneration.set(identity.pointerId, identity.gestureGeneration);
    const state = {confirmed: [], preview: [], active: true};
    gestures.set(keyOf(identity), state);
    return snapshot(state);
  }

  function update(input = {}) {
    const identity = identityOf(input);
    const state = current(identity);
    if (!state) return emptySnapshot();
    const {samples, predictedSamples = []} = input;
    const confirmedBatch = normalizeSamples(samples, 'samples', maxBatchPoints);
    if (confirmedBatch.length === 0) throw new RangeError('samples must not be empty');
    const predictedBatch = normalizeSamples(predictedSamples, 'predictedSamples', maxBatchPoints);
    const priorTimestamp = state.confirmed.at(-1)?.timeStamp ?? -Infinity;
    if (confirmedBatch[0].timeStamp < priorTimestamp) {
      throw new RangeError('confirmed timestamps must not move backwards');
    }

    const nextConfirmed = [...state.confirmed, ...confirmedBatch];
    const confirmedTailTimestamp = nextConfirmed.at(-1).timeStamp;
    const nextPreview = predictedBatch.filter(point => point.timeStamp > confirmedTailTimestamp);
    if (nextConfirmed.length + nextPreview.length > maxTotalPoints) {
      throw new RangeError('stylus gesture exceeds maxTotalPoints');
    }

    state.confirmed = nextConfirmed;
    state.preview = nextPreview;
    return snapshot(state);
  }

  function read(input) {
    const identity = identityOf(input);
    return snapshot(current(identity));
  }

  function cancel(input) {
    const identity = identityOf(input);
    const state = current(identity);
    if (!state) return emptySnapshot();
    state.preview = [];
    state.active = false;
    const result = snapshot(state);
    gestures.delete(keyOf(identity));
    return result;
  }

  function lostCapture(input) {
    return cancel(input);
  }

  function finish(input) {
    const identity = identityOf(input);
    const state = current(identity);
    if (!state) return Object.freeze([]);
    state.preview = [];
    state.active = false;
    const result = immutablePoints(state.confirmed);
    gestures.delete(keyOf(identity));
    return result;
  }

  return Object.freeze({begin, update, read, cancel, lostCapture, finish});
}
