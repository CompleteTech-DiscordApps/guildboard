const QUEUES = new Set(["admission", "output"]);

function plainRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return Object.values(Object.getOwnPropertyDescriptors(value)).every((descriptor) =>
    Object.hasOwn(descriptor, "value"),
  );
}

function nonnegativeCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function intervalKey(interval) {
  if (!plainRecord(interval)) return;
  const { startUtc, endUtc } = interval;
  if (
    typeof startUtc !== "string" ||
    typeof endUtc !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(startUtc) ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(endUtc)
  )
    return;
  const start = Date.parse(startUtc);
  const end = Date.parse(endUtc);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return;
  if (new Date(start).toISOString() !== startUtc || new Date(end).toISOString() !== endUtc) return;
  return `${startUtc}/${endUtc}`;
}

function intervalBounds(interval) {
  return { start: Date.parse(interval.startUtc), end: Date.parse(interval.endUtc) };
}

function key(component, queue, interval) {
  const intervalId = intervalKey(interval);
  if (typeof component !== "string" || component.length === 0 || !QUEUES.has(queue) || !intervalId)
    return;
  return JSON.stringify([component, queue, intervalId]);
}

// Evaluate only caller-declared synthetic scope. Recovery needs at least two
// distinct intervals and a complete depth, capacity and rejection counter for
// every expected component/queue/interval tuple.
export function evaluateSyntheticQueueObservationsV1(input) {
  if (!plainRecord(input)) return;
  const { expected, observations, recoveryLevel } = input;
  if (
    !Array.isArray(expected) ||
    expected.length === 0 ||
    !Array.isArray(observations) ||
    !Number.isFinite(recoveryLevel) ||
    recoveryLevel < 0 ||
    recoveryLevel > 1
  )
    return;

  const expectedKeys = new Set();
  const expectedEntries = [];
  const intervals = new Set();
  const intervalsByScope = new Map();
  for (const item of expected) {
    if (!plainRecord(item)) return;
    const itemKey = key(item.component, item.queue, item.interval);
    if (!itemKey || expectedKeys.has(itemKey)) return;
    expectedKeys.add(itemKey);
    intervals.add(intervalKey(item.interval));
    const scope = JSON.stringify([item.component, item.queue]);
    if (!intervalsByScope.has(scope)) intervalsByScope.set(scope, []);
    intervalsByScope.get(scope).push(intervalBounds(item.interval));
    expectedEntries.push({
      itemKey,
      component: item.component,
      queue: item.queue,
      interval: item.interval,
    });
  }

  const consecutiveForEveryScope = [...intervalsByScope.values()].every((scopeIntervals) => {
    if (scopeIntervals.length < 2) return false;
    scopeIntervals.sort((left, right) => left.start - right.start || left.end - right.end);
    return scopeIntervals.every(
      (interval, index) => index === 0 || scopeIntervals[index - 1].end === interval.start,
    );
  });

  const observedByKey = new Map();
  for (const observation of observations) {
    if (!plainRecord(observation)) return;
    const itemKey = key(observation.component, observation.queue, observation.interval);
    if (!itemKey) return;
    if (!observedByKey.has(itemKey)) observedByKey.set(itemKey, []);
    observedByKey.get(itemKey).push(observation);
  }

  const results = expectedEntries.map((entry) => {
    const matches = observedByKey.get(entry.itemKey) ?? [];
    const observation = matches.length === 1 ? matches[0] : undefined;
    const complete = Boolean(
      observation &&
      nonnegativeCount(observation.depth) &&
      nonnegativeCount(observation.capacity) &&
      nonnegativeCount(observation.rejections),
    );
    const fullCapacity =
      complete && observation.capacity > 0 ? observation.depth >= observation.capacity : null;
    const result = {
      component: entry.component,
      queue: entry.queue,
      interval: entry.interval,
      evidenceComplete: complete,
      depth: complete ? observation.depth : null,
      capacity: complete ? observation.capacity : null,
      fullCapacity: complete ? fullCapacity : null,
      rejections: complete ? observation.rejections : null,
      occupancy:
        complete && observation.capacity > 0 ? observation.depth / observation.capacity : null,
    };
    return Object.freeze(result);
  });

  const recovery = results.some((result) => !result.evidenceComplete)
    ? "unknown"
    : intervals.size >= 2 &&
        consecutiveForEveryScope &&
        results.every(
          (result) =>
            result.capacity > 0 && result.rejections === 0 && result.occupancy <= recoveryLevel,
        )
      ? "recovered"
      : "not_recovered";

  return Object.freeze({
    recoveryLevel,
    recovery,
    results: Object.freeze(results),
  });
}
