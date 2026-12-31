import { readPlainOptions } from "./clock.mjs";

const WINDOW_OPTIONS = new Set(["clock", "limits", "sharedPauseUntilMs"]);
const REQUEST_OPTIONS = new Set(["signal"]);

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertTimestamp(value, message) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(message);
}

function abortError(signal) {
  if (signal.reason instanceof Error) return signal.reason;
  const error = new Error("Request cancelled before retry");
  error.name = "AbortError";
  return error;
}

/** Build an isolated request budget for SDK and API tests using an injected test clock. */
export function createSdkRateWindow(options = undefined) {
  const fields = readPlainOptions(options, WINDOW_OPTIONS, "Invalid SDK rate window options");
  const { clock, limits, sharedPauseUntilMs = 0 } = fields;
  if (
    !isRecord(clock) ||
    typeof clock.nowMs !== "function" ||
    typeof clock.setTimeout !== "function" ||
    typeof clock.clearTimeout !== "function"
  ) {
    throw new TypeError("SDK rate window needs a deterministic test clock");
  }
  if (!isRecord(limits)) throw new TypeError("SDK rate window needs bucket limits");
  assertTimestamp(sharedPauseUntilMs, "Invalid shared pause cutoff");

  const buckets = new Map();
  for (const [name, limit] of Object.entries(limits)) {
    if (name.length === 0 || name.length > 128 || !isRecord(limit)) {
      throw new TypeError("Invalid SDK rate bucket");
    }
    const spec = readPlainOptions(limit, new Set(["capacity", "windowMs"]), "Invalid SDK rate bucket");
    if (
      !Number.isSafeInteger(spec.capacity) ||
      spec.capacity < 1 ||
      spec.capacity > 1_000_000 ||
      !Number.isSafeInteger(spec.windowMs) ||
      spec.windowMs < 1 ||
      spec.windowMs > 2_147_483_647
    ) {
      throw new RangeError("Invalid SDK rate bucket");
    }
    buckets.set(name, {
      capacity: spec.capacity,
      windowMs: spec.windowMs,
      used: 0,
      resetAtMs: undefined,
      blockedRequests: 0,
    });
  }
  if (buckets.size === 0) throw new TypeError("SDK rate window needs at least one bucket");

  let pauseUntilMs = sharedPauseUntilMs;
  const pendingWaiters = new Set();

  function bucketFor(name) {
    if (typeof name !== "string" || !buckets.has(name)) {
      throw new TypeError("Unknown SDK rate bucket");
    }
    return buckets.get(name);
  }

  function refresh(bucket, nowMs) {
    if (bucket.resetAtMs === undefined) bucket.resetAtMs = nowMs + bucket.windowMs;
    if (nowMs >= bucket.resetAtMs) {
      const elapsedWindows = Math.floor((nowMs - bucket.resetAtMs) / bucket.windowMs) + 1;
      bucket.resetAtMs += elapsedWindows * bucket.windowMs;
      bucket.used = 0;
    }
  }

  function waitUntil(targetMs, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortError(signal));
        return;
      }
      let handle;
      const waiter = { wake: undefined };
      const cleanup = () => {
        pendingWaiters.delete(waiter);
        signal?.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        clock.clearTimeout(handle);
        cleanup();
        reject(abortError(signal));
      };
      waiter.wake = () => {
        clock.clearTimeout(handle);
        cleanup();
        resolve();
      };
      try {
        handle = clock.setTimeout(() => {
          cleanup();
          resolve();
        }, targetMs - clock.nowMs());
        pendingWaiters.add(waiter);
        signal?.addEventListener("abort", onAbort, { once: true });
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
  }

  async function request(name, options = undefined) {
    const bucket = bucketFor(name);
    const requestFields = readPlainOptions(options, REQUEST_OPTIONS, "Invalid SDK rate request options");
    const signal = requestFields.signal;
    if (signal !== undefined && (!isRecord(signal) || typeof signal.addEventListener !== "function")) {
      throw new TypeError("Invalid SDK rate request signal");
    }
    const startedAtMs = clock.nowMs();
    while (true) {
      if (signal?.aborted) throw abortError(signal);
      const nowMs = clock.nowMs();
      refresh(bucket, nowMs);
      const isSharedPaused = nowMs < pauseUntilMs;
      if (!isSharedPaused && bucket.used < bucket.capacity) {
        bucket.used += 1;
        return Object.freeze({ bucket: name, admittedAtMs: nowMs, waitedMs: nowMs - startedAtMs });
      }
      bucket.blockedRequests += 1;
      const retryAtMs = Math.max(
        isSharedPaused ? pauseUntilMs : nowMs,
        bucket.used >= bucket.capacity ? bucket.resetAtMs : nowMs,
      );
      await waitUntil(retryAtMs, signal);
    }
  }

  function observe(name) {
    const bucket = bucketFor(name);
    const nowMs = clock.nowMs();
    refresh(bucket, nowMs);
    return Object.freeze({
      bucket: name,
      remaining: bucket.capacity - bucket.used,
      resetAtMs: bucket.resetAtMs,
      blockedRequests: bucket.blockedRequests,
      sharedPauseUntilMs: pauseUntilMs,
    });
  }

  return Object.freeze({
    request,
    observe,
    setSharedPauseUntil(untilMs) {
      assertTimestamp(untilMs, "Invalid shared pause cutoff");
      pauseUntilMs = untilMs;
      for (const waiter of [...pendingWaiters]) waiter.wake();
      return pauseUntilMs;
    },
  });
}
