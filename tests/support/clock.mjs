import { setImmediate } from "node:timers";
import { types } from "node:util";

export const DEFAULT_INITIAL_EPOCH_MS = Date.UTC(2026, 0, 1, 0, 0, 0, 0);
export const MAX_EPOCH_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999);
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

const DEFAULT_MAX_TIMERS = 4_096;
const MAX_CONFIGURED_TIMERS = 65_536;
const DEFAULT_MAX_STEPS = 10_000;
const MAX_CONFIGURED_STEPS = 1_000_000;
const scheduleImmediate = setImmediate;

const CLOCK_OPTION_KEYS = new Set([
  "initialTime",
  "initialMonotonicMs",
  "maxTimers",
  "maxSteps",
  "available",
]);

export function readPlainOptions(value, allowedKeys, message) {
  if (value === undefined) {
    return Object.create(null);
  }
  if (typeof value !== "object" || value === null || types.isProxy(value)) {
    throw new TypeError(message);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(message);
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length > allowedKeys.size) {
    throw new TypeError(message);
  }
  const fields = Object.create(null);
  for (const key of keys) {
    if (typeof key !== "string" || !allowedKeys.has(key)) {
      throw new TypeError(message);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError(message);
    }
    fields[key] = descriptor.value;
  }
  return fields;
}

export function parseUtcTimestampMs(value) {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0 || value > MAX_EPOCH_MS) {
      throw new RangeError("Invalid UTC timestamp");
    }
    return value;
  }
  if (
    typeof value === "object" &&
    value !== null &&
    !types.isProxy(value) &&
    types.isDate(value) &&
    Object.getPrototypeOf(value) === Date.prototype
  ) {
    const ms = Date.prototype.valueOf.call(value);
    if (!Number.isSafeInteger(ms) || ms < 0 || ms > MAX_EPOCH_MS) {
      throw new RangeError("Invalid UTC timestamp");
    }
    return ms;
  }
  if (typeof value === "string") {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$(?![\s\S])/.test(value)) {
      throw new RangeError("Invalid UTC timestamp");
    }
    const ms = Date.parse(value);
    if (!Number.isSafeInteger(ms) || ms < 0 || ms > MAX_EPOCH_MS) {
      throw new RangeError("Invalid UTC timestamp");
    }
    const canonical = value.length === 20 ? `${value.slice(0, -1)}.000Z` : value;
    if (new Date(ms).toISOString() !== canonical) {
      throw new RangeError("Invalid UTC timestamp");
    }
    return ms;
  }
  throw new RangeError("Invalid UTC timestamp");
}

function flushMicrotasks() {
  // Yield to Node so it drains queued microtasks before simulated time advances.
  return new Promise((resolve) => scheduleImmediate(resolve));
}

export function createTestClock(options = undefined) {
  const fields = readPlainOptions(options, CLOCK_OPTION_KEYS, "Invalid test clock options");

  const initialEpochMs =
    fields.initialTime === undefined
      ? DEFAULT_INITIAL_EPOCH_MS
      : parseUtcTimestampMs(fields.initialTime);

  const initialMonotonicMs =
    fields.initialMonotonicMs === undefined ? 0 : fields.initialMonotonicMs;
  if (
    typeof initialMonotonicMs !== "number" ||
    !Number.isSafeInteger(initialMonotonicMs) ||
    initialMonotonicMs < 0 ||
    initialMonotonicMs > Number.MAX_SAFE_INTEGER - MAX_EPOCH_MS
  ) {
    throw new RangeError("Invalid initial monotonic time");
  }

  const maxTimers = fields.maxTimers === undefined ? DEFAULT_MAX_TIMERS : fields.maxTimers;
  if (
    typeof maxTimers !== "number" ||
    !Number.isSafeInteger(maxTimers) ||
    maxTimers < 1 ||
    maxTimers > MAX_CONFIGURED_TIMERS
  ) {
    throw new RangeError("Invalid maxTimers bound");
  }

  const maxSteps = fields.maxSteps === undefined ? DEFAULT_MAX_STEPS : fields.maxSteps;
  if (
    typeof maxSteps !== "number" ||
    !Number.isSafeInteger(maxSteps) ||
    maxSteps < 1 ||
    maxSteps > MAX_CONFIGURED_STEPS
  ) {
    throw new RangeError("Invalid maxSteps bound");
  }

  let available = fields.available === undefined ? true : fields.available;
  if (typeof available !== "boolean") {
    throw new TypeError("Invalid test clock options");
  }

  let currentEpochMs = initialEpochMs;
  let currentMonotonicMs = initialMonotonicMs;
  let nextSequence = 0;
  let nextHandleId = 0;
  let stepping = false;
  const activeTimers = new Map();

  function requireServerTime() {
    if (!available) {
      throw new Error("Server time unavailable");
    }
    return currentEpochMs;
  }

  function validateAdvanceDelta(deltaMs) {
    if (
      typeof deltaMs !== "number" ||
      !Number.isSafeInteger(deltaMs) ||
      deltaMs < 0 ||
      currentEpochMs + deltaMs > MAX_EPOCH_MS ||
      currentMonotonicMs + deltaMs > Number.MAX_SAFE_INTEGER
    ) {
      throw new RangeError("Invalid clock advance");
    }
    return currentEpochMs + deltaMs;
  }

  function resolveTargetEpoch(targetTime) {
    const targetEpochMs = parseUtcTimestampMs(targetTime);
    if (targetEpochMs < currentEpochMs) {
      throw new RangeError("Cannot move test clock backward");
    }
    validateAdvanceDelta(targetEpochMs - currentEpochMs);
    return targetEpochMs;
  }

  function registerTimer(kind, callback, rawDelay, args) {
    if (typeof callback !== "function") {
      throw new TypeError("Timer callback must be a function");
    }
    const minDelay = kind === "interval" ? 1 : 0;
    const delayMs = kind === "timeout" && rawDelay === undefined ? 0 : rawDelay;
    if (
      typeof delayMs !== "number" ||
      !Number.isSafeInteger(delayMs) ||
      delayMs < minDelay ||
      delayMs > MAX_TIMER_DELAY_MS ||
      currentEpochMs + delayMs > MAX_EPOCH_MS ||
      currentMonotonicMs + delayMs > Number.MAX_SAFE_INTEGER
    ) {
      throw new RangeError(`Invalid ${kind} delay`);
    }
    if (activeTimers.size >= maxTimers) {
      throw new RangeError("Timer capacity exceeded");
    }

    const handle = Object.freeze(
      Object.assign(Object.create(null), {
        id: ++nextHandleId,
        kind,
      }),
    );
    const entry = {
      handle,
      kind,
      callback,
      args,
      intervalMs: kind === "interval" ? delayMs : 0,
      dueEpochMs: currentEpochMs + delayMs,
      sequence: ++nextSequence,
      active: true,
    };
    activeTimers.set(handle, entry);
    return handle;
  }

  function cancelTimer(handle) {
    if (typeof handle !== "object" || handle === null) {
      return;
    }
    const entry = activeTimers.get(handle);
    if (!entry) {
      return;
    }
    entry.active = false;
    activeTimers.delete(handle);
  }

  function pickEarliest(cutoffEpochMs) {
    let earliest;
    for (const entry of activeTimers.values()) {
      if (entry.dueEpochMs > cutoffEpochMs) {
        continue;
      }
      if (
        earliest === undefined ||
        entry.dueEpochMs < earliest.dueEpochMs ||
        (entry.dueEpochMs === earliest.dueEpochMs && entry.sequence < earliest.sequence)
      ) {
        earliest = entry;
      }
    }
    return earliest;
  }

  function stepClockTo(targetEpochMs) {
    const delta = targetEpochMs - currentEpochMs;
    if (delta > 0) {
      currentEpochMs = targetEpochMs;
      currentMonotonicMs += delta;
    }
  }

  function fireTimer(entry) {
    stepClockTo(entry.dueEpochMs);
    if (entry.kind === "timeout") {
      entry.active = false;
      activeTimers.delete(entry.handle);
    } else {
      const nextDue = currentEpochMs + entry.intervalMs;
      if (
        nextDue <= MAX_EPOCH_MS &&
        currentMonotonicMs + entry.intervalMs <= Number.MAX_SAFE_INTEGER
      ) {
        entry.dueEpochMs = nextDue;
        entry.sequence = ++nextSequence;
      } else {
        entry.active = false;
        activeTimers.delete(entry.handle);
      }
    }
    Reflect.apply(entry.callback, undefined, entry.args);
  }

  function guardNotStepping() {
    if (stepping) {
      throw new Error("Concurrent clock advancement is not permitted");
    }
  }

  function advanceToEpochSync(targetEpochMs) {
    guardNotStepping();
    stepping = true;
    let fired = 0;
    try {
      while (true) {
        const next = pickEarliest(targetEpochMs);
        if (!next) {
          break;
        }
        if (fired >= maxSteps) {
          throw new RangeError("Timer step limit exceeded");
        }
        fired += 1;
        fireTimer(next);
      }
      stepClockTo(targetEpochMs);
      return fired;
    } finally {
      stepping = false;
    }
  }

  async function advanceToEpochAsync(targetEpochMs) {
    guardNotStepping();
    stepping = true;
    let fired = 0;
    try {
      await flushMicrotasks();
      while (true) {
        const next = pickEarliest(targetEpochMs);
        if (!next) {
          break;
        }
        if (fired >= maxSteps) {
          throw new RangeError("Timer step limit exceeded");
        }
        fired += 1;
        fireTimer(next);
        await flushMicrotasks();
      }
      stepClockTo(targetEpochMs);
      await flushMicrotasks();
      return fired;
    } finally {
      stepping = false;
    }
  }

  return Object.freeze({
    isAvailable() {
      return available;
    },
    setAvailable(nextAvailable) {
      if (typeof nextAvailable !== "boolean") {
        throw new TypeError("Clock availability must be a boolean");
      }
      available = nextAvailable;
    },
    now() {
      return requireServerTime();
    },
    nowMs() {
      return requireServerTime();
    },
    nowIso() {
      return new Date(requireServerTime()).toISOString();
    },
    nowDate() {
      return new Date(requireServerTime());
    },
    monotonicMs() {
      return currentMonotonicMs;
    },
    pendingCount() {
      return activeTimers.size;
    },
    nextDueMs() {
      return pickEarliest(MAX_EPOCH_MS)?.dueEpochMs;
    },
    setTimeout(callback, delayMs = undefined, ...args) {
      return registerTimer("timeout", callback, delayMs, args);
    },
    clearTimeout(handle) {
      cancelTimer(handle);
    },
    setInterval(callback, intervalMs, ...args) {
      return registerTimer("interval", callback, intervalMs, args);
    },
    clearInterval(handle) {
      cancelTimer(handle);
    },
    clearAll() {
      const cleared = activeTimers.size;
      for (const entry of activeTimers.values()) {
        entry.active = false;
      }
      activeTimers.clear();
      return cleared;
    },
    advanceBy(deltaMs) {
      guardNotStepping();
      const targetEpochMs = validateAdvanceDelta(deltaMs);
      return advanceToEpochSync(targetEpochMs);
    },
    advanceTo(targetTime) {
      guardNotStepping();
      const targetEpochMs = resolveTargetEpoch(targetTime);
      return advanceToEpochSync(targetEpochMs);
    },
    runNext() {
      guardNotStepping();
      stepping = true;
      try {
        const next = pickEarliest(MAX_EPOCH_MS);
        if (!next) {
          return false;
        }
        fireTimer(next);
        return true;
      } finally {
        stepping = false;
      }
    },
    runAll() {
      guardNotStepping();
      stepping = true;
      let fired = 0;
      try {
        while (activeTimers.size > 0) {
          const next = pickEarliest(MAX_EPOCH_MS);
          if (!next) {
            break;
          }
          if (fired >= maxSteps) {
            throw new RangeError("Timer step limit exceeded");
          }
          fired += 1;
          fireTimer(next);
        }
        return fired;
      } finally {
        stepping = false;
      }
    },
    async advanceByAsync(deltaMs) {
      guardNotStepping();
      const targetEpochMs = validateAdvanceDelta(deltaMs);
      return advanceToEpochAsync(targetEpochMs);
    },
    async advanceToAsync(targetTime) {
      guardNotStepping();
      const targetEpochMs = resolveTargetEpoch(targetTime);
      return advanceToEpochAsync(targetEpochMs);
    },
    async runNextAsync() {
      guardNotStepping();
      stepping = true;
      try {
        await flushMicrotasks();
        const next = pickEarliest(MAX_EPOCH_MS);
        if (!next) {
          return false;
        }
        fireTimer(next);
        await flushMicrotasks();
        return true;
      } finally {
        stepping = false;
      }
    },
    async runAllAsync() {
      guardNotStepping();
      stepping = true;
      let fired = 0;
      try {
        await flushMicrotasks();
        while (activeTimers.size > 0) {
          const next = pickEarliest(MAX_EPOCH_MS);
          if (!next) {
            break;
          }
          if (fired >= maxSteps) {
            throw new RangeError("Timer step limit exceeded");
          }
          fired += 1;
          fireTimer(next);
          await flushMicrotasks();
        }
        return fired;
      } finally {
        stepping = false;
      }
    },
  });
}
