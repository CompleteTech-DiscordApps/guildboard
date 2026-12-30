import {
  MAX_EPOCH_MS,
  createTestClock,
  parseUtcTimestampMs,
  readPlainOptions,
} from "./clock.mjs";

const DOMAIN_OPTION_KEYS = new Set([
  "initialTime",
  "initialMonotonicMs",
  "maxTimers",
  "maxSteps",
  "observers",
]);
const OBSERVER_OPTION_KEYS = new Set(["id", "offsetMs", "available"]);
const DEFAULT_OBSERVERS = Object.freeze([
  Object.freeze({ id: "observer-a" }),
  Object.freeze({ id: "observer-b" }),
]);

function validateOffset(offsetMs) {
  if (typeof offsetMs !== "number" || !Number.isSafeInteger(offsetMs)) {
    throw new RangeError("Invalid observer UTC offset");
  }
  return offsetMs;
}

export function createFixtureClockDomains(options = undefined) {
  const fields = readPlainOptions(options, DOMAIN_OPTION_KEYS, "Invalid clock domain options");
  const clock = createTestClock({
    initialTime: fields.initialTime,
    initialMonotonicMs: fields.initialMonotonicMs,
    maxTimers: fields.maxTimers,
    maxSteps: fields.maxSteps,
  });
  const configuredObservers = fields.observers ?? DEFAULT_OBSERVERS;
  if (!Array.isArray(configuredObservers) || configuredObservers.length < 2) {
    throw new TypeError("At least two clock observers are required");
  }

  const observers = new Map();
  for (const configured of configuredObservers) {
    const observer = readPlainOptions(
      configured,
      OBSERVER_OPTION_KEYS,
      "Invalid clock observer options",
    );
    const { id, offsetMs = 0, available = true } = observer;
    if (
      typeof id !== "string" ||
      id.length < 1 ||
      id.length > 64 ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id) ||
      observers.has(id)
    ) {
      throw new TypeError("Invalid or duplicate clock observer identity");
    }
    validateOffset(offsetMs);
    if (typeof available !== "boolean") {
      throw new TypeError("Invalid clock observer availability");
    }
    const utcMs = clock.nowMs() + offsetMs;
    if (!Number.isSafeInteger(utcMs) || utcMs < 0 || utcMs > MAX_EPOCH_MS) {
      throw new RangeError("Observer UTC time is out of range");
    }
    observers.set(id, { offsetMs, available });
  }

  function stateFor(id) {
    const state = observers.get(id);
    if (!state) {
      throw new RangeError("Unknown clock observer");
    }
    return state;
  }

  function observerUtc(state) {
    if (!state.available) {
      throw new Error("Observer UTC unavailable");
    }
    const utcMs = clock.nowMs() + state.offsetMs;
    if (!Number.isSafeInteger(utcMs) || utcMs < 0 || utcMs > MAX_EPOCH_MS) {
      throw new RangeError("Observer UTC time is out of range");
    }
    return utcMs;
  }

  function setOffset(id, nextOffsetMs) {
    const state = stateFor(id);
    validateOffset(nextOffsetMs);
    const nextUtcMs = clock.nowMs() + nextOffsetMs;
    if (!Number.isSafeInteger(nextUtcMs) || nextUtcMs < 0 || nextUtcMs > MAX_EPOCH_MS) {
      throw new RangeError("Observer UTC time is out of range");
    }
    state.offsetMs = nextOffsetMs;
    return nextOffsetMs;
  }

  function validateAdvanceTarget(targetBaseUtc) {
    if (
      !Number.isSafeInteger(targetBaseUtc) ||
      targetBaseUtc < 0 ||
      targetBaseUtc > MAX_EPOCH_MS
    ) {
      throw new RangeError("Clock domain advance exceeds UTC range");
    }
    for (const state of observers.values()) {
      if (!state.available) {
        continue;
      }
      const targetObserverUtc = targetBaseUtc + state.offsetMs;
      if (
        !Number.isSafeInteger(targetObserverUtc) ||
        targetObserverUtc < 0 ||
        targetObserverUtc > MAX_EPOCH_MS
      ) {
        throw new RangeError("Clock domain advance exceeds observer UTC range");
      }
    }
  }

  function makeObserver(id) {
    const state = stateFor(id);
    return Object.freeze({
      id,
      sample() {
        let utcMs = null;
        if (state.available) {
          utcMs = observerUtc(state);
        }
        return Object.freeze({ observerId: id, utcMs, monotonicMs: clock.monotonicMs() });
      },
      nowMs() {
        return observerUtc(state);
      },
      nowIso() {
        return new Date(observerUtc(state)).toISOString();
      },
      nowDate() {
        return new Date(observerUtc(state));
      },
      monotonicMs() {
        return clock.monotonicMs();
      },
      isAvailable() {
        return state.available;
      },
      setAvailable(available) {
        if (typeof available !== "boolean") {
          throw new TypeError("Observer availability must be a boolean");
        }
        if (available && !state.available) {
          const utcMs = clock.nowMs() + state.offsetMs;
          if (!Number.isSafeInteger(utcMs) || utcMs < 0 || utcMs > MAX_EPOCH_MS) {
            throw new RangeError("Observer UTC time is out of range");
          }
        }
        state.available = available;
      },
      offsetMs() {
        return state.offsetMs;
      },
      setOffsetMs(nextOffsetMs) {
        return setOffset(id, nextOffsetMs);
      },
      adjustOffsetBy(deltaMs) {
        validateOffset(deltaMs);
        const nextOffsetMs = state.offsetMs + deltaMs;
        if (!Number.isSafeInteger(nextOffsetMs)) {
          throw new RangeError("Observer UTC offset overflow");
        }
        return setOffset(id, nextOffsetMs);
      },
    });
  }

  function sample(id) {
    const result = observerViews.get(id);
    if (!result) {
      throw new RangeError("Unknown clock observer");
    }
    return result.sample();
  }

  const observerViews = new Map([...observers.keys()].map((id) => [id, makeObserver(id)]));
  return Object.freeze({
    observer(id) {
      const result = observerViews.get(id);
      if (!result) {
        throw new RangeError("Unknown clock observer");
      }
      return result;
    },
    observerIds() {
      return Object.freeze([...observerViews.keys()]);
    },
    sample(id) {
      return sample(id);
    },
    samplePair(firstId, secondId) {
      return Object.freeze([sample(firstId), sample(secondId)]);
    },
    monotonicMs() {
      return clock.monotonicMs();
    },
    pendingCount() {
      return clock.pendingCount();
    },
    nextDueMs() {
      return clock.nextDueMs();
    },
    setTimeout(...args) {
      return clock.setTimeout(...args);
    },
    clearTimeout(handle) {
      clock.clearTimeout(handle);
    },
    setInterval(...args) {
      return clock.setInterval(...args);
    },
    clearInterval(handle) {
      clock.clearInterval(handle);
    },
    clearAll() {
      return clock.clearAll();
    },
    advanceBy(deltaMs) {
      if (typeof deltaMs !== "number" || !Number.isSafeInteger(deltaMs) || deltaMs < 0) {
        throw new RangeError("Invalid clock domain advance");
      }
      const targetBaseUtc = clock.nowMs() + deltaMs;
      validateAdvanceTarget(targetBaseUtc);
      return clock.advanceBy(deltaMs);
    },
    advanceTo(targetTime) {
      const targetUtc = parseUtcTimestampMs(targetTime);
      const deltaMs = targetUtc - clock.nowMs();
      if (deltaMs < 0) {
        throw new RangeError("Cannot move shared clock backward");
      }
      validateAdvanceTarget(targetUtc);
      return clock.advanceTo(targetUtc);
    },
    runNext() {
      return clock.runNext();
    },
    runAll() {
      return clock.runAll();
    },
    advanceByAsync(deltaMs) {
      // Validate the complete shared target before yielding to timer callbacks.
      if (typeof deltaMs !== "number" || !Number.isSafeInteger(deltaMs) || deltaMs < 0) {
        return Promise.reject(new RangeError("Invalid clock domain advance"));
      }
      const targetBaseUtc = clock.nowMs() + deltaMs;
      try {
        validateAdvanceTarget(targetBaseUtc);
      } catch (error) {
        return Promise.reject(error);
      }
      return clock.advanceByAsync(deltaMs);
    },
    advanceToAsync(targetTime) {
      let targetUtc;
      try {
        targetUtc = parseUtcTimestampMs(targetTime);
        const deltaMs = targetUtc - clock.nowMs();
        if (deltaMs < 0) {
          throw new RangeError("Cannot move shared clock backward");
        }
        validateAdvanceTarget(targetUtc);
      } catch (error) {
        return Promise.reject(error);
      }
      return clock.advanceToAsync(targetUtc);
    },
    runNextAsync() {
      return clock.runNextAsync();
    },
    runAllAsync() {
      return clock.runAllAsync();
    },
  });
}
