const DEFAULT_MAX_PENDING = 4_096;
const DEFAULT_MAX_WORK_PER_STEP = 10_000;
const DEFAULT_MAX_TRACE = 256;
const MAX_CONFIGURED_BOUND = 1_000_000;

const OPTION_KEYS = new Set(["maxPending", "maxWorkPerStep", "maxTrace"]);

function readOptions(options) {
  if (options === undefined) return Object.create(null);
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new TypeError("Invalid event-turn options");
  }
  const prototype = Object.getPrototypeOf(options);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Invalid event-turn options");
  }
  const result = Object.create(null);
  for (const key of Reflect.ownKeys(options)) {
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (
      typeof key !== "string" ||
      !OPTION_KEYS.has(key) ||
      !descriptor?.enumerable ||
      !Object.hasOwn(descriptor, "value")
    ) {
      throw new TypeError("Invalid event-turn options");
    }
    result[key] = descriptor.value;
  }
  return result;
}

function readBound(value, fallback, label) {
  const bound = value === undefined ? fallback : value;
  if (!Number.isSafeInteger(bound) || bound < 1 || bound > MAX_CONFIGURED_BOUND) {
    throw new RangeError(`Invalid ${label} bound`);
  }
  return bound;
}

function readName(name) {
  if (typeof name !== "string" || name.length === 0 || name.length > 128) {
    throw new TypeError(
      "Event-turn task name must be a non-empty string of at most 128 characters",
    );
  }
  return name;
}

/**
 * Create one isolated task queue. Enqueue named callbacks, schedule named fixture
 * microtasks, then call step() to run one task and drain its checkpoint. New tasks
 * wait for the next step; microtasks scheduled by checkpoint callbacks join that
 * checkpoint. This is an explicit fixture model and does not patch globals or
 * represent native browser event-loop ordering.
 */
export function createEventTurns(options = undefined) {
  const fields = readOptions(options);
  const maxPending = readBound(fields.maxPending, DEFAULT_MAX_PENDING, "pending task");
  const maxWorkPerStep = readBound(
    fields.maxWorkPerStep,
    DEFAULT_MAX_WORK_PER_STEP,
    "per-step work",
  );
  const maxTrace = readBound(fields.maxTrace, DEFAULT_MAX_TRACE, "trace");

  const tasks = [];
  const microtasks = [];
  const live = new Map();
  const events = [];
  let nextHandleId = 0;
  let nextTraceSequence = 0;
  let stepping = false;
  let checkpointPending = false;

  function record(type, item, detail = undefined) {
    if (events.length === maxTrace) events.shift();
    const event = {
      sequence: ++nextTraceSequence,
      type,
      name: item?.name,
      handleId: item?.handle.id,
    };
    if (detail !== undefined) event.detail = detail;
    events.push(Object.freeze(event));
  }

  function enqueue(queue, kind, rawName, callback) {
    const name = readName(rawName);
    if (typeof callback !== "function")
      throw new TypeError("Event-turn callback must be a function");
    if (live.size >= maxPending) throw new RangeError("Event-turn pending capacity exceeded");
    const handle = Object.freeze(Object.assign(Object.create(null), { id: ++nextHandleId, kind }));
    const item = { handle, name, callback, queue, active: true };
    live.set(handle, item);
    queue.push(item);
    record("scheduled", item);
    return handle;
  }

  function takeNext(queue) {
    while (queue.length > 0) {
      const item = queue.shift();
      if (item.active) return item;
    }
    return undefined;
  }

  function runCallback(item, kind) {
    item.active = false;
    live.delete(item.handle);
    record(`${kind}-started`, item);
    try {
      Reflect.apply(item.callback, undefined, []);
      record(`${kind}-completed`, item);
      return { occurred: false };
    } catch (error) {
      record(`${kind}-threw`, item, error instanceof Error ? error.name : typeof error);
      return { occurred: true, error };
    }
  }

  function drainCheckpoint(work, failure) {
    while (microtasks.length > 0) {
      if (work.count >= maxWorkPerStep) {
        checkpointPending = true;
        const error = new RangeError("Event-turn work limit exceeded");
        if (failure.occurred) error.cause = failure.error;
        throw error;
      }
      const item = takeNext(microtasks);
      if (!item) break;
      work.count += 1;
      const result = runCallback(item, "microtask");
      if (!failure.occurred && result.occurred) failure.error = result.error;
      failure.occurred ||= result.occurred;
    }
    checkpointPending = false;
    return failure;
  }

  return Object.freeze({
    enqueue(name, callback) {
      return enqueue(tasks, "task", name, callback);
    },
    scheduleMicrotask(name, callback) {
      return enqueue(microtasks, "microtask", name, callback);
    },
    cancel(handle) {
      const item = live.get(handle);
      if (!item) return false;
      item.active = false;
      live.delete(handle);
      record("cancelled", item);
      const index = item.queue.indexOf(item);
      if (index !== -1) item.queue.splice(index, 1);
      item.callback = undefined;
      return true;
    },
    step() {
      if (stepping) throw new Error("Recursive event-turn stepping is not permitted");
      stepping = true;
      try {
        const work = { count: 0 };
        const failure = { occurred: false, error: undefined };
        if (!checkpointPending) {
          const item = takeNext(tasks);
          if (!item) return false;
          work.count += 1;
          checkpointPending = true;
          const result = runCallback(item, "task");
          failure.occurred = result.occurred;
          failure.error = result.error;
        }
        drainCheckpoint(work, failure);
        if (failure.occurred) throw failure.error;
        return true;
      } finally {
        stepping = false;
      }
    },
    pendingCount() {
      return live.size;
    },
    trace() {
      return Object.freeze(events.slice());
    },
  });
}
