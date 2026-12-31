const MAX_INTERVALS = 4_096;
const MAX_ENDPOINT_LENGTH = 128;
const MAX_EPOCH_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999);

function isPlainRecord(value) {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function validateEndpoint(value) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_ENDPOINT_LENGTH ||
    value.trim() !== value
  ) {
    throw new TypeError("Invalid partition endpoint");
  }
  return value;
}

function validateTime(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_EPOCH_MS) {
    throw new RangeError("Invalid partition time");
  }
  return value;
}

function readInterval(value) {
  if (!isPlainRecord(value)) throw new TypeError("Invalid partition interval");
  const keys = Reflect.ownKeys(value);
  if (
    keys.length !== 4 ||
    !["from", "to", "startMs", "endMs"].every((key) => keys.includes(key))
  ) {
    throw new TypeError("Invalid partition interval");
  }
  const fields = Object.create(null);
  for (const key of keys) {
    if (typeof key !== "string") throw new TypeError("Invalid partition interval");
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError("Invalid partition interval");
    }
    fields[key] = descriptor.value;
  }
  const from = validateEndpoint(fields.from);
  const to = validateEndpoint(fields.to);
  const startMs = validateTime(fields.startMs);
  const endMs = validateTime(fields.endMs);
  if (from === to || startMs >= endMs) throw new RangeError("Invalid partition interval");
  return { from, to, startMs, endMs };
}

function directionKey(from, to) {
  return JSON.stringify([from, to]);
}

export function createPartitionCalendar(intervals) {
  if (!Array.isArray(intervals) || intervals.length > MAX_INTERVALS) {
    throw new RangeError("Invalid partition interval list");
  }

  const grouped = new Map();
  for (const raw of intervals) {
    const interval = readInterval(raw);
    const key = directionKey(interval.from, interval.to);
    let group = grouped.get(key);
    if (!group) {
      group = { from: interval.from, to: interval.to, intervals: [] };
      grouped.set(key, group);
    }
    group.intervals.push({ startMs: interval.startMs, endMs: interval.endMs });
  }

  const byDirection = new Map();
  const changes = new Set();
  for (const [key, group] of grouped) {
    group.intervals.sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);
    const normalized = [];
    for (const interval of group.intervals) {
      const previous = normalized.at(-1);
      if (previous && interval.startMs <= previous.endMs) {
        previous.endMs = Math.max(previous.endMs, interval.endMs);
      } else {
        normalized.push({ ...interval });
      }
    }
    for (const interval of normalized) {
      changes.add(interval.startMs);
      changes.add(interval.endMs);
    }
    byDirection.set(key, normalized);
  }
  const orderedChanges = [...changes].sort((left, right) => left - right);

  function canSend(from, to, atMs) {
    validateEndpoint(from);
    validateEndpoint(to);
    validateTime(atMs);
    if (from === to) return true;
    const outages = byDirection.get(directionKey(from, to));
    if (!outages) return true;
    let low = 0;
    let high = outages.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (outages[middle].startMs <= atMs) low = middle + 1;
      else high = middle;
    }
    const candidate = outages[low - 1];
    return !candidate || atMs >= candidate.endMs;
  }

  function nextChangeAfter(atMs) {
    validateTime(atMs);
    let low = 0;
    let high = orderedChanges.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (orderedChanges[middle] <= atMs) low = middle + 1;
      else high = middle;
    }
    return orderedChanges[low];
  }

  return Object.freeze({ canSend, nextChangeAfter });
}
