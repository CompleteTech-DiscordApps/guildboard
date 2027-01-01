const DEFAULT_MAX_PENDING = 256;
const SCOPE_OPTION_KEYS = new Set(["maxPending"]);

function abortError() {
  const error = new Error("Fixture clock sleep aborted");
  error.name = "AbortError";
  return error;
}

function readOptions(options) {
  if (options === undefined) return Object.create(null);
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new TypeError("Invalid fixture clock sleep options");
  }
  const prototype = Object.getPrototypeOf(options);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Invalid fixture clock sleep options");
  }
  const fields = Object.create(null);
  for (const key of Reflect.ownKeys(options)) {
    if (typeof key !== "string" || !SCOPE_OPTION_KEYS.has(key)) {
      throw new TypeError("Invalid fixture clock sleep options");
    }
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError("Invalid fixture clock sleep options");
    }
    fields[key] = descriptor.value;
  }
  return fields;
}

function readSleepOptions(options) {
  if (options === undefined) return undefined;
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new TypeError("Invalid fixture clock sleep options");
  }
  const prototype = Object.getPrototypeOf(options);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Invalid fixture clock sleep options");
  }
  const keys = Reflect.ownKeys(options);
  if (keys.some((key) => key !== "signal")) {
    throw new TypeError("Invalid fixture clock sleep options");
  }
  const descriptor = Object.getOwnPropertyDescriptor(options, "signal");
  if (!descriptor) return undefined;
  if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
    throw new TypeError("Invalid fixture clock sleep options");
  }
  const { signal } = descriptor.value === undefined ? {} : { signal: descriptor.value };
  if (
    signal !== undefined &&
    (typeof signal !== "object" || signal === null ||
      typeof signal.addEventListener !== "function" ||
      typeof signal.removeEventListener !== "function" ||
      typeof signal.aborted !== "boolean")
  ) {
    throw new TypeError("Invalid abort signal");
  }
  return signal;
}

export function createFixtureClockSleepScope(clock, options = undefined) {
  if (
    typeof clock !== "object" || clock === null ||
    typeof clock.setTimeout !== "function" ||
    typeof clock.clearTimeout !== "function"
  ) {
    throw new TypeError("A test clock is required");
  }
  const fields = readOptions(options);
  const maxPending = fields.maxPending === undefined ? DEFAULT_MAX_PENDING : fields.maxPending;
  if (!Number.isSafeInteger(maxPending) || maxPending < 1) {
    throw new RangeError("Invalid pending sleep bound");
  }

  const pending = new Set();
  let disposed = false;

  function remove(record) {
    if (!pending.delete(record)) return false;
    if (record.signal && record.abortListener) {
      record.signal.removeEventListener("abort", record.abortListener);
      record.abortListener = undefined;
    }
    if (record.handle !== undefined) {
      clock.clearTimeout(record.handle);
      record.handle = undefined;
    }
    return true;
  }

  function settle(record, action, value) {
    if (!remove(record)) return;
    action(value);
  }

  function sleep(delayMs, options = undefined) {
    let signal;
    try {
      signal = readSleepOptions(options);
    } catch (error) {
      return Promise.reject(error);
    }
    if (disposed || signal?.aborted) return Promise.reject(abortError());
    if (pending.size >= maxPending) {
      return Promise.reject(new RangeError("Pending sleep capacity exceeded"));
    }

    return new Promise((resolve, reject) => {
      const record = { signal, abortListener: undefined, handle: undefined, reject };
      pending.add(record);
      try {
        if (signal) {
          record.abortListener = () => settle(record, reject, abortError());
          signal.addEventListener("abort", record.abortListener, { once: true });
          if (signal.aborted) {
            record.abortListener();
            return;
          }
        }
        record.handle = clock.setTimeout(() => settle(record, resolve), delayMs);
      } catch (error) {
        try {
          remove(record);
        } catch (cleanupError) {
          reject(new AggregateError([error, cleanupError], "Sleep registration and cleanup failed"));
          return;
        }
        reject(error);
      }
    });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const record of [...pending]) {
      settle(record, record.reject, abortError());
    }
  }

  return Object.freeze({
    sleep,
    pendingCount: () => pending.size,
    dispose,
  });
}
