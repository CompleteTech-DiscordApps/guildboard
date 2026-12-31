import {scenePointAtClientAnchor} from './viewport-roundtrip.mjs';

const DEFAULT_MAX_TOTAL_POINTS = 4096;

function finiteTimestamp(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError('pointer timestamp must be a finite nonnegative number');
  }
  return value;
}

function pressureOf(value) {
  if (value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new RangeError('pointer pressure must be absent or between zero and one');
  }
  return value;
}

function normalizePointerSample(value, transform, order) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('pointer samples must be objects');
  }
  const timeStamp = finiteTimestamp(value.timeStamp);
  const scenePoint = scenePointAtClientAnchor({
    clientAnchor: {x: value.clientX, y: value.clientY},
    editorOffset: transform.editorOffset,
    viewport: transform.viewport,
  });
  return {
    timeStamp,
    x: scenePoint.x,
    y: scenePoint.y,
    pressure: pressureOf(value.pressure),
    clientX: value.clientX,
    clientY: value.clientY,
    order,
  };
}

function sortSamples(samples) {
  return samples.sort((a, b) => a.timeStamp - b.timeStamp || a.order - b.order);
}

function publicSamples(samples) {
  return samples.map(({timeStamp, x, y, pressure}) => ({timeStamp, x, y, pressure}));
}

/**
 * Build a bounded synthetic trace from dispatched pointermove batches.
 * The dispatch endpoint wins when a coalesced sample has the same timestamp
 * and client position; equal-time samples at different positions are retained.
 * Every sample in a batch uses that batch's captured editor offset and viewport.
 */
export function createPointerBatchTrace({maxTotalPoints = DEFAULT_MAX_TOTAL_POINTS} = {}) {
  if (!Number.isSafeInteger(maxTotalPoints) || maxTotalPoints < 1) {
    throw new RangeError('maxTotalPoints must be a positive safe integer');
  }

  const confirmed = [];
  let predicted = [];

  function consume({event, editorOffset, viewport, coalescedEvents = [], predictedEvents = []} = {}) {
    if (event === null || typeof event !== 'object' || Array.isArray(event)) {
      throw new TypeError('event must be a pointer sample');
    }
    if (!Array.isArray(coalescedEvents) || !Array.isArray(predictedEvents)) {
      throw new TypeError('coalescedEvents and predictedEvents must be arrays');
    }

    const transform = {editorOffset, viewport};
    const endpoint = normalizePointerSample(event, transform, coalescedEvents.length);
    const endpointKey = `${endpoint.timeStamp}\0${endpoint.clientX}\0${endpoint.clientY}`;
    const normalizedCoalesced = coalescedEvents
      .map((sample, index) => normalizePointerSample(sample, transform, index));
    if (normalizedCoalesced.some(sample => sample.timeStamp > endpoint.timeStamp)) {
      throw new RangeError('coalesced pointer timestamps cannot follow the dispatched endpoint');
    }
    const uniqueCoalesced = normalizedCoalesced
      .filter(sample => `${sample.timeStamp}\0${sample.clientX}\0${sample.clientY}` !== endpointKey);
    const confirmedBatch = sortSamples([...uniqueCoalesced, endpoint]);
    const nextPredicted = sortSamples(predictedEvents.map((sample, index) =>
      normalizePointerSample(sample, transform, index)));

    if (confirmed.length > 0 && confirmedBatch[0].timeStamp < confirmed.at(-1).timeStamp) {
      throw new RangeError('pointer batch timestamps must not move backwards');
    }
    if (confirmed.length + confirmedBatch.length + nextPredicted.length > maxTotalPoints) {
      throw new RangeError('pointer trace exceeds maxTotalPoints');
    }

    confirmed.push(...confirmedBatch);
    predicted = nextPredicted;
    return read();
  }

  function read() {
    return {confirmed: publicSamples(confirmed), predicted: publicSamples(predicted)};
  }

  function cancel() {
    predicted = [];
    return read();
  }

  return Object.freeze({consume, cancel, read});
}
