import { RasterCache } from './raster-cache.mjs';

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const elementKey = (request) => JSON.stringify([request.boardId, request.elementId]);
const rasterKey = (request) => JSON.stringify([
  request.boardId,
  request.elementId,
  request.contentVersion,
  request.width,
  request.height,
  request.scale,
]);

function validateTrace(events, budgets) {
  if (!Array.isArray(events)) throw new TypeError('trace events must be an array');
  if (!Array.isArray(budgets) || budgets.length === 0 ||
      budgets.some((budget) => !Number.isSafeInteger(budget) || budget < 0)) {
    throw new TypeError('budgets must be a nonempty array of nonnegative safe integers');
  }
  for (const [index, event] of events.entries()) {
    if (!isRecord(event)) throw new TypeError(`trace event ${index} must be an object`);
    if (event.type === 'reset') {
      if (typeof event.boardId !== 'string' || event.boardId.length === 0) {
        throw new TypeError(`trace reset ${index} needs a boardId`);
      }
      continue;
    }
    if (event.type !== 'request') throw new TypeError(`unknown trace event type at ${index}`);
    if (!Number.isSafeInteger(event.completeAt) || event.completeAt < index || event.completeAt > events.length) {
      throw new RangeError(`request ${index} completeAt must be between its event and the trace end`);
    }
    // RasterCache performs the canonical validation without changing cache state.
    const probe = new RasterCache({ byteBudget: Number.MAX_SAFE_INTEGER });
    probe.request(event);
  }
}

function runTrial(events, byteBudget) {
  const cache = new RasterCache({ byteBudget });
  const scheduled = new Map();
  const completed = new Map();
  const seenKeys = new Set();
  const successfulKeys = new Set();
  // Mirror the cache's retained-key LRU order so resets only attribute entries
  // that still exist when the context is invalidated.
  const retainedKeys = new Map();
  const lastKeyByElement = new Map();
  const resetKeys = new Set();
  const pendingKeys = new Map();
  const retiredKeys = new Map();
  const classifications = {
    firstUse: 0,
    repeatedAfterEviction: 0,
    changedInputs: 0,
    lateCompletionRework: 0,
    contextReset: 0,
    ambiguous: 0,
    hits: 0,
    misses: 0,
  };
  const observations = [];
  let peakRetainedBytes = 0;

  const observe = () => {
    const stats = cache.stats();
    peakRetainedBytes = Math.max(peakRetainedBytes, stats.bytesUsed);
  };
  const deliver = (dueAt) => {
    for (const item of scheduled.get(dueAt) ?? []) {
      const result = cache.complete(item.ticket);
      pendingKeys.delete(item.ticket);
      if (result === 'cached') {
        successfulKeys.add(item.key);
        resetKeys.delete(item.key);
        retiredKeys.delete(item.key);
        const bytes = item.width * item.height * 4;
        retainedKeys.delete(item.key);
        while ([...retainedKeys.values()].reduce((sum, size) => sum + size, 0) + bytes > byteBudget) {
          retainedKeys.delete(retainedKeys.keys().next().value);
        }
        retainedKeys.set(item.key, bytes);
      }
      completed.set(item.ticket, { ticket: item.ticket, result, key: item.key, completeAt: dueAt });
      observe();
    }
    scheduled.delete(dueAt);
  };

  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (event.type === 'reset') {
      cache.resetContext(event.boardId);
      for (const key of retainedKeys.keys()) {
        if (JSON.parse(key)[0] === event.boardId) {
          resetKeys.add(key);
          retainedKeys.delete(key);
        }
      }
      for (const [ticket, item] of pendingKeys) {
        if (JSON.parse(item.key)[0] === event.boardId) {
          pendingKeys.delete(ticket);
          retiredKeys.set(item.key, (retiredKeys.get(item.key) ?? 0) + 1);
        }
      }
      observe();
      deliver(index);
      continue;
    }

    const key = rasterKey(event);
    const element = elementKey(event);
    const previousKey = lastKeyByElement.get(element);
    const wasSeen = seenKeys.has(key);
    const wasSuccessful = successfulKeys.has(key);
    const wasReset = resetKeys.has(key);
    const hadRetiredWork = (retiredKeys.get(key) ?? 0) > 0;
    const result = cache.request(event);
    if (result.status === 'hit') {
      const bytes = retainedKeys.get(key);
      retainedKeys.delete(key);
      retainedKeys.set(key, bytes);
    }
    seenKeys.add(key);
    lastKeyByElement.set(element, key);

    let cause;
    if (result.status === 'hit') {
      cause = 'hit';
      classifications.hits += 1;
    } else {
      classifications.misses += 1;
      if (hadRetiredWork) {
        cause = 'late_completion_rework';
        retiredKeys.set(key, retiredKeys.get(key) - 1);
      } else if (wasReset) {
        cause = 'context_reset';
      } else if (wasSeen && wasSuccessful) {
        cause = 'repeated_after_eviction';
      } else if (previousKey !== undefined && previousKey !== key) {
        cause = 'changed_inputs';
      } else if (!wasSeen) {
        cause = 'first_use';
      } else {
        cause = 'ambiguous';
      }
      classifications[cause === 'late_completion_rework' ? 'lateCompletionRework' :
        cause === 'repeated_after_eviction' ? 'repeatedAfterEviction' :
          cause === 'changed_inputs' ? 'changedInputs' :
            cause === 'context_reset' ? 'contextReset' :
              cause === 'first_use' ? 'firstUse' : 'ambiguous'] += 1;
      const item = { ticket: result.ticket, key, width: event.width, height: event.height };
      pendingKeys.set(result.ticket, item);
      const queue = scheduled.get(event.completeAt) ?? [];
      queue.push(item);
      scheduled.set(event.completeAt, queue);
    }
    observations.push({ index, boardId: event.boardId, elementId: event.elementId, outcome: result.status, cause });
    observe();
    deliver(index);
  }
  deliver(events.length);

  const stats = cache.stats();
  const requestCount = observations.length;
  if (classifications.hits + classifications.misses !== requestCount ||
      stats.hits !== classifications.hits || stats.misses !== classifications.misses) {
    throw new Error('request and cache outcome reconciliation failed');
  }
  return {
    byteBudget,
    requestCount,
    cache: stats,
    classifications,
    peakRetainedBytes,
    observations,
    completions: [...completed.values()].map(({ ticket, result, key, completeAt }) => ({
      ticket,
      result,
      boardId: JSON.parse(key)[0],
      elementId: JSON.parse(key)[1],
      completeAt,
    })),
  };
}

/** Replay one immutable synthetic trace independently at each supplied budget. */
export function replayRasterReuseTrace({ events, budgets } = {}) {
  validateTrace(events, budgets);
  return budgets.map((byteBudget) => runTrial(events, byteBudget));
}
