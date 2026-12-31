const DEFAULT_FRAME_DELTA_MS = 16;
const DEFAULT_MAX_CALLBACKS = 1_000;
const DEFAULT_MAX_STEPS = 10_000;
const MAX_BOUND = 1_000_000;
const OPTION_KEYS = new Set(["clock", "maxCallbacks", "maxSteps"]);
let nextAnimationFrameHandle = 0;

function readOptions(options) {
  if (options === undefined) return {};
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Invalid animation frame options");
  }
  for (const key of Reflect.ownKeys(options)) {
    if (typeof key !== "string" || !OPTION_KEYS.has(key)) {
      throw new TypeError("Invalid animation frame options");
    }
  }
  return options;
}

function readBound(value, fallback, name) {
  const bound = value === undefined ? fallback : value;
  if (!Number.isSafeInteger(bound) || bound < 1 || bound > MAX_BOUND) {
    throw new RangeError(`Invalid ${name} bound`);
  }
  return bound;
}

function requireClock(clock) {
  if (
    clock === null ||
    typeof clock !== "object" ||
    typeof clock.monotonicMs !== "function" ||
    typeof clock.advanceBy !== "function"
  ) {
    throw new TypeError("Animation frames require a test clock");
  }
  const reading = clock.monotonicMs();
  if (!Number.isSafeInteger(reading) || reading < 0) {
    throw new RangeError("Invalid monotonic clock reading");
  }
  return clock;
}

/** Create an isolated animation-frame queue driven by an existing test clock. */
export function createAnimationFrames(options = undefined) {
  const fields = readOptions(options);
  const clock = requireClock(fields.clock);
  const maxCallbacks = readBound(fields.maxCallbacks, DEFAULT_MAX_CALLBACKS, "callback");
  const maxSteps = readBound(fields.maxSteps, DEFAULT_MAX_STEPS, "frame step");
  const pending = new Map();
  const callbackFailures = [];
  let steps = 0;

  function requestAnimationFrame(callback) {
    if (typeof callback !== "function") {
      throw new TypeError("Animation frame callback must be a function");
    }
    if (pending.size >= maxCallbacks) {
      throw new RangeError("Animation frame callback capacity exceeded");
    }
    if (nextAnimationFrameHandle >= Number.MAX_SAFE_INTEGER) {
      throw new RangeError("Animation frame handle space exhausted");
    }
    const handle = ++nextAnimationFrameHandle;
    pending.set(handle, callback);
    return handle;
  }

  function cancelAnimationFrame(handle) {
    if (typeof handle === "number") pending.delete(handle);
  }

  function step(deltaMs = DEFAULT_FRAME_DELTA_MS) {
    if (!Number.isSafeInteger(deltaMs) || deltaMs < 0) {
      throw new RangeError("Invalid frame delta");
    }
    if (steps >= maxSteps) {
      throw new RangeError("Animation frame step limit exceeded");
    }

    // Advancing can fail. Do it before consuming callbacks or the step budget.
    clock.advanceBy(deltaMs);
    const timestamp = clock.monotonicMs();
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
      throw new RangeError("Invalid monotonic clock reading");
    }
    steps += 1;

    // Freeze this frame's membership. Any registrations made during dispatch
    // remain in pending for the next explicit step.
    const frameHandles = [...pending.keys()];
    let dispatched = 0;
    for (const handle of frameHandles) {
      const callback = pending.get(handle);
      if (callback === undefined) continue;
      pending.delete(handle);
      dispatched += 1;
      try {
        Reflect.apply(callback, undefined, [timestamp]);
      } catch (error) {
        callbackFailures.push(Object.freeze({ handle, error }));
      }
    }
    return dispatched;
  }

  function pendingHandles() {
    return [...pending.keys()];
  }

  function failures() {
    return callbackFailures.slice();
  }

  function assertIdle() {
    if (pending.size !== 0) {
      throw new Error(`Pending animation frame handles: ${pendingHandles().join(", ")}`);
    }
  }

  return Object.freeze({
    requestAnimationFrame,
    cancelAnimationFrame,
    step,
    pendingCount: () => pending.size,
    pendingHandles,
    failures,
    assertIdle,
  });
}
