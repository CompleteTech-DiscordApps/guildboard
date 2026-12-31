const MAX_OBSERVATIONS = 10_000;
const MAX_ID_LENGTH = 128;
const STATUSES = new Set(['active', 'cancelled', 'superseded']);

function object(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${name} must be an object`);
  }
}

function time(value, name) {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(`${name} must be a finite nonnegative monotonic timestamp`);
  }
}

function id(value, name) {
  if (typeof value !== 'string' || value.length < 1 || value.length > MAX_ID_LENGTH) {
    throw new TypeError(`${name} must be a nonempty string of at most ${MAX_ID_LENGTH} characters`);
  }
}

function boundedArray(value, name) {
  if (!Array.isArray(value) || value.length > MAX_OBSERVATIONS) {
    throw new TypeError(`${name} must be an array of at most ${MAX_OBSERVATIONS} observations`);
  }
}

function uniqueById(items, name) {
  const map = new Map();
  for (const item of items) {
    object(item, `${name} entry`);
    id(item.id, `${name} id`);
    if (map.has(item.id)) throw new TypeError(`${name} ids must be unique`);
    map.set(item.id, item);
  }
  return map;
}

function normalizeTrace(trace) {
  object(trace, 'trace');
  boundedArray(trace.inputs, 'inputs');
  boundedArray(trace.frames, 'frames');
  boundedArray(trace.presentations, 'presentations');
  boundedArray(trace.backgroundIntervals, 'backgroundIntervals');

  const inputs = uniqueById(trace.inputs, 'input');
  for (const input of inputs.values()) {
    time(input.at, `input ${input.id} at`);
    const status = input.status ?? 'active';
    if (!STATUSES.has(status)) throw new TypeError(`input ${input.id} has an invalid status`);
  }

  const frames = uniqueById(trace.frames, 'frame');
  let correlations = 0;
  for (const frame of frames.values()) {
    time(frame.finishedAt, `frame ${frame.id} finishedAt`);
    boundedArray(frame.inputIds, `frame ${frame.id} inputIds`);
    if (new Set(frame.inputIds).size !== frame.inputIds.length) {
      throw new TypeError(`frame ${frame.id} inputIds must be unique`);
    }
    correlations += frame.inputIds.length;
    if (correlations > MAX_OBSERVATIONS) {
      throw new RangeError(`trace correlations exceed ${MAX_OBSERVATIONS}`);
    }
    for (const inputId of frame.inputIds) {
      id(inputId, `frame ${frame.id} input id`);
      if (!inputs.has(inputId)) throw new TypeError(`frame ${frame.id} references an unknown input`);
    }
  }

  const callbackCounts = new Map();
  const firstPresentation = new Map();
  for (const presentation of trace.presentations) {
    object(presentation, 'presentation');
    id(presentation.frameId, 'presentation frameId');
    time(presentation.at, 'presentation at');
    const frame = frames.get(presentation.frameId);
    if (!frame) throw new TypeError('presentation references an unknown frame');
    if (presentation.at < frame.finishedAt) {
      throw new TypeError('presentation cannot precede frame completion');
    }
    callbackCounts.set(frame.id, (callbackCounts.get(frame.id) ?? 0) + 1);
    const prior = firstPresentation.get(frame.id);
    if (prior === undefined || presentation.at < prior) firstPresentation.set(frame.id, presentation.at);
  }

  const intervals = trace.backgroundIntervals.map(interval => {
    object(interval, 'background interval');
    time(interval.start, 'background interval start');
    time(interval.end, 'background interval end');
    if (interval.end < interval.start) throw new TypeError('background interval end precedes start');
    return { start: interval.start, end: interval.end };
  }).filter(interval => interval.end > interval.start).sort((a, b) => a.start - b.start || a.end - b.end);

  return { inputs, frames, firstPresentation, callbackCounts, intervals };
}

function mergedIntervals(intervals) {
  const merged = [];
  for (const interval of intervals) {
    const last = merged.at(-1);
    if (last && interval.start <= last.end) last.end = Math.max(last.end, interval.end);
    else merged.push({ ...interval });
  }
  return merged;
}

function backgroundDuration(start, end, intervals) {
  let duration = 0;
  for (const interval of intervals) {
    const overlap = Math.min(end, interval.end) - Math.max(start, interval.start);
    if (overlap > 0) duration += overlap;
  }
  return duration;
}

/**
 * Measure synthetic input-to-first-visible-paint durations in one supplied
 * monotonic time domain. A paint counts only when a presentation callback
 * exists for a frame explicitly correlated with that input. This is a local
 * trace analysis, not a browser or editor performance claim.
 */
export function measureScenePaintLatency(trace) {
  const normalized = normalizeTrace(trace);
  const background = mergedIntervals(normalized.intervals);
  const frameInputs = new Map();
  let duplicatePresentationCallbacks = 0;

  for (const frame of normalized.frames.values()) {
    for (const inputId of frame.inputIds) {
      const list = frameInputs.get(inputId) ?? [];
      const presentedAt = normalized.firstPresentation.get(frame.id);
      if (presentedAt !== undefined) list.push({ frame, presentedAt });
      frameInputs.set(inputId, list);
    }
    const count = normalized.callbackCounts.get(frame.id) ?? 0;
    if (count > 1) duplicatePresentationCallbacks += count - 1;
  }

  const samples = [];
  const rawDurationsMs = [];
  const foregroundDurationsMs = [];
  let cancelledGestures = 0;
  let supersededSamples = 0;
  let unpresentedWork = 0;
  let painted = 0;

  for (const input of normalized.inputs.values()) {
    const status = input.status ?? 'active';
    if (status === 'cancelled') {
      cancelledGestures++;
      samples.push({ inputId: input.id, outcome: 'cancelled' });
      continue;
    }
    if (status === 'superseded') {
      supersededSamples++;
      samples.push({ inputId: input.id, outcome: 'superseded' });
      continue;
    }

    const candidates = frameInputs.get(input.id) ?? [];
    candidates.sort((left, right) => left.presentedAt - right.presentedAt ||
      left.frame.id.localeCompare(right.frame.id));
    const first = candidates[0];
    if (!first) {
      unpresentedWork++;
      samples.push({ inputId: input.id, outcome: 'unpresented' });
      continue;
    }

    const rawDurationMs = first.presentedAt - input.at;
    if (rawDurationMs < 0) throw new TypeError(`input ${input.id} is after its first presentation`);
    const foregroundDurationMs = rawDurationMs - backgroundDuration(input.at, first.presentedAt, background);
    painted++;
    rawDurationsMs.push(rawDurationMs);
    foregroundDurationsMs.push(foregroundDurationMs);
    // Allocate a detached preview for every input, even when several inputs
    // were folded into the same presented frame.
    const preview = {
      frameId: first.frame.id,
      finishedAt: first.frame.finishedAt,
      presentedAt: first.presentedAt,
      inputIds: [...first.frame.inputIds],
    };
    samples.push({ inputId: input.id, outcome: 'painted', rawDurationMs,
      foregroundDurationMs, preview });
  }

  const backgroundDurationMs = background.reduce((sum, interval) => sum + interval.end - interval.start, 0);
  if (!Number.isFinite(backgroundDurationMs)) {
    throw new RangeError('background duration exceeds finite numeric precision');
  }
  const denominators = {
    inputs: normalized.inputs.size,
    painted,
    cancelledGestures,
    supersededSamples,
    unpresentedWork,
    duplicatePresentationCallbacks,
    backgroundIntervals: normalized.intervals.length,
  };
  return {
    samples,
    summary: {
      denominators,
      rawDurationsMs,
      foregroundDurationsMs,
      backgroundDurationMs,
      duplicatePresentationCallbacks,
    },
  };
}
