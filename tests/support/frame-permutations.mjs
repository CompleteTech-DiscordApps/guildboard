const DEFAULT_EXPLORATION_LIMIT = 10_000;
const MAX_FRAMES = 12;
const MAX_BUDGET = MAX_FRAMES;
const MAX_REORDERS = (MAX_FRAMES * (MAX_FRAMES - 1)) / 2;
const OPTION_KEYS = new Set([
  "senders",
  "constraints",
  "maxLosses",
  "maxDuplicates",
  "maxReorders",
  "explorationLimit",
]);

function assertPlainRecord(value, label) {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null)
  ) {
    throw new TypeError(`${label} must be a plain object`);
  }
}

function budget(value, label, fallback = 0, maximum = MAX_BUDGET) {
  const chosen = value === undefined ? fallback : value;
  if (!Number.isSafeInteger(chosen) || chosen < 0 || chosen > maximum) {
    throw new RangeError(`${label} must be an integer from 0 to ${maximum}`);
  }
  return chosen;
}

function validate(options) {
  assertPlainRecord(options, "options");
  for (const key of Reflect.ownKeys(options)) {
    if (typeof key !== "string" || !OPTION_KEYS.has(key)) {
      throw new TypeError("Unknown frame schedule option");
    }
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (!descriptor || !("value" in descriptor)) {
      throw new TypeError("Frame schedule options cannot contain accessors");
    }
  }
  if (!Array.isArray(options.senders) || options.senders.length === 0) {
    throw new TypeError("senders must be a non-empty array");
  }

  const senders = [];
  const frames = [];
  const senderIds = new Set();
  const frameIds = new Set();
  for (const sender of options.senders) {
    assertPlainRecord(sender, "sender");
    if (
      typeof sender.senderId !== "string" ||
      sender.senderId.length === 0 ||
      senderIds.has(sender.senderId) ||
      !Array.isArray(sender.frames)
    ) {
      throw new TypeError("Each sender needs a unique senderId and frames array");
    }
    senderIds.add(sender.senderId);
    const entries = [];
    for (const frame of sender.frames) {
      assertPlainRecord(frame, "frame");
      if (
        typeof frame.id !== "string" ||
        frame.id.length === 0 ||
        frameIds.has(frame.id)
      ) {
        throw new TypeError("Frame ids must be non-empty and globally unique");
      }
      frameIds.add(frame.id);
      const entry = { senderId: sender.senderId, frame, frameId: frame.id, index: frames.length };
      frames.push(entry);
      entries.push(entry);
      if (frames.length > MAX_FRAMES) {
        throw new RangeError(`At most ${MAX_FRAMES} frames are supported`);
      }
    }
    senders.push({ senderId: sender.senderId, frames: entries });
  }

  const constraints = options.constraints === undefined ? [] : options.constraints;
  if (!Array.isArray(constraints)) {
    throw new TypeError("constraints must be an array");
  }
  const edges = [];
  const adjacency = new Map([...frameIds].map((id) => [id, []]));
  for (const constraint of constraints) {
    assertPlainRecord(constraint, "constraint");
    const { before, after } = constraint;
    if (
      typeof before !== "string" ||
      typeof after !== "string" ||
      !frameIds.has(before) ||
      !frameIds.has(after) ||
      before === after
    ) {
      throw new TypeError("Invalid frame ordering constraint");
    }
    edges.push([before, after]);
    adjacency.get(before).push(after);
  }
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) throw new TypeError("Cyclic frame ordering constraint");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const next of adjacency.get(id)) visit(next);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of frameIds) visit(id);

  const limit = options.explorationLimit === undefined
    ? DEFAULT_EXPLORATION_LIMIT
    : options.explorationLimit;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000_000) {
    throw new RangeError("explorationLimit must be an integer from 1 to 1000000");
  }
  return {
    senders,
    frames,
    edges,
    maxLosses: budget(options.maxLosses, "maxLosses"),
    maxDuplicates: budget(options.maxDuplicates, "maxDuplicates"),
    maxReorders: budget(options.maxReorders, "maxReorders", 0, MAX_REORDERS),
    limit,
  };
}

function* frameSubsets(frames, maxLosses, maxDuplicates) {
  const retained = [];
  function* choose(position, losses) {
    if (position === frames.length) {
      yield* duplicateCounts(0, 0);
      return;
    }
    if (losses < maxLosses) yield* choose(position + 1, losses + 1);
    retained.push(frames[position]);
    yield* choose(position + 1, losses);
    retained.pop();
  }
  function* duplicateCounts(position, used) {
    if (position === retained.length) {
      const tokens = [];
      for (let i = 0; i < retained.length; i += 1) {
        const entry = retained[i];
        const copies = duplicateCountsForCurrent[i];
        for (let occurrence = 0; occurrence <= copies; occurrence += 1) {
          tokens.push({ ...entry, occurrence });
        }
      }
      yield tokens;
      return;
    }
    for (let copies = 0; copies <= maxDuplicates - used; copies += 1) {
      duplicateCountsForCurrent[position] = copies;
      yield* duplicateCounts(position + 1, used + copies);
    }
  }
  const duplicateCountsForCurrent = [];
  yield* choose(0, 0);
}

function* orderedSchedules(config) {
  const { frames, edges, maxReorders } = config;
  for (const tokens of frameSubsets(frames, config.maxLosses, config.maxDuplicates)) {
    const after = new Map(tokens.map((token) => [token.frameId, []]));
    const beforeCount = new Map(tokens.map((token) => [token.frameId, 0]));
    for (const [before, next] of edges) {
      if (!after.has(before) || !after.has(next)) continue;
      after.get(before).push(next);
      beforeCount.set(next, beforeCount.get(next) + 1);
    }
    const remaining = [...tokens];
    const prefix = [];
    const deliveredCounts = new Map();
    function* order(inversions) {
      if (remaining.length === 0) {
        yield prefix.map(({ senderId, frameId, frame, occurrence }) => ({
          senderId,
          frameId,
          frame,
          occurrence,
        }));
        return;
      }
      for (let index = 0; index < remaining.length; index += 1) {
        const token = remaining[index];
        const alreadyDelivered = deliveredCounts.get(token.frameId) ?? 0;
        const required = after.get(token.frameId);
        if (required.some((id) => deliveredCounts.has(id))) continue;
        if (alreadyDelivered > 0 && token.occurrence !== alreadyDelivered) continue;
        if (alreadyDelivered === 0 && token.occurrence !== 0) continue;
        if (beforeCount.get(token.frameId) > 0 && alreadyDelivered === 0) {
          const predecessorsPresent = edges
            .filter(([, next]) => next === token.frameId)
            .every(([before]) => !tokens.some((candidate) => candidate.frameId === before) ||
              (deliveredCounts.get(before) ?? 0) === tokens.filter((candidate) => candidate.frameId === before).length);
          if (!predecessorsPresent) continue;
        }
        let addedInversions = 0;
        for (const prior of prefix) if (prior.index > token.index) addedInversions += 1;
        if (inversions + addedInversions > maxReorders) continue;
        remaining.splice(index, 1);
        prefix.push(token);
        deliveredCounts.set(token.frameId, alreadyDelivered + 1);
        yield* order(inversions + addedInversions);
        if (alreadyDelivered === 0) deliveredCounts.delete(token.frameId);
        else deliveredCounts.set(token.frameId, alreadyDelivered);
        prefix.pop();
        remaining.splice(index, 0, token);
      }
    }
    yield* order(0);
  }
}

/**
 * Lazily enumerates small schedules. Loss and duplicate budgets count original
 * frames and extra deliveries; reorder budget counts inversions of original
 * frame order. `explorationLimit` caps yielded schedules and sets `truncated`
 * when another schedule exists beyond that cap.
 */
export function enumerateFrameSchedules(options) {
  const config = validate(options);
  const source = orderedSchedules(config);
  let explored = 0;
  let truncated = false;
  let closed = false;
  const iterator = {
    get explored() {
      return explored;
    },
    get truncated() {
      return truncated;
    },
    next() {
      if (closed) return { done: true, value: undefined };
      if (explored >= config.limit) {
        truncated = !source.next().done;
        closed = true;
        return { done: true, value: undefined };
      }
      const next = source.next();
      if (next.done) {
        closed = true;
        return next;
      }
      explored += 1;
      if (explored === config.limit) {
        truncated = !source.next().done;
        closed = true;
      }
      return next;
    },
    return() {
      closed = true;
      source.return();
      return { done: true, value: undefined };
    },
    [Symbol.iterator]() {
      return this;
    },
  };
  return iterator;
}
