import { MAX_EPOCH_MS, createTestClock } from "./clock.mjs";

/**
 * Add independently scripted wall-clock corrections to a deterministic clock.
 * Timer deadlines and advancement remain owned by the wrapped elapsed clock.
 */
export function createTestCalendarClock(clock = createTestClock()) {
  if (
    typeof clock !== "object" ||
    clock === null ||
    typeof clock.nowMs !== "function" ||
    typeof clock.monotonicMs !== "function" ||
    typeof clock.setTimeout !== "function" ||
    typeof clock.clearTimeout !== "function" ||
    typeof clock.advanceBy !== "function"
  ) {
    throw new TypeError("A compatible test clock is required");
  }

  let offsetMs = 0;
  let disposed = false;
  const scheduled = new Map();

  function requireActive() {
    if (disposed) throw new Error("Calendar clock disposed");
  }

  function currentWallMs() {
    const wallMs = clock.nowMs() + offsetMs;
    if (!Number.isSafeInteger(wallMs) || wallMs < 0 || wallMs > MAX_EPOCH_MS) {
      throw new RangeError("Calendar clock time out of range");
    }
    return wallMs;
  }

  function adjustBy(deltaMs) {
    requireActive();
    if (!Number.isSafeInteger(deltaMs)) throw new RangeError("Invalid wall-clock adjustment");
    const nextWallMs = currentWallMs() + deltaMs;
    if (!Number.isSafeInteger(nextWallMs) || nextWallMs < 0 || nextWallMs > MAX_EPOCH_MS) {
      throw new RangeError("Calendar clock time out of range");
    }
    offsetMs += deltaMs;
  }

  function schedule(delayMs, action) {
    requireActive();
    const record = { handle: undefined };
    record.handle = clock.setTimeout(() => {
      scheduled.delete(record.handle);
      if (!disposed) action();
    }, delayMs);
    scheduled.set(record.handle, record);
    return record.handle;
  }

  function scheduleAdjustment(delayMs, deltaMs) {
    requireActive();
    if (!Number.isSafeInteger(deltaMs)) throw new RangeError("Invalid wall-clock adjustment");
    const nextWallMs = currentWallMs() + deltaMs;
    if (!Number.isSafeInteger(nextWallMs) || nextWallMs < 0 || nextWallMs > MAX_EPOCH_MS) {
      throw new RangeError("Calendar clock time out of range");
    }
    return schedule(delayMs, () => adjustBy(deltaMs));
  }

  function scheduleAvailability(delayMs, available) {
    requireActive();
    if (typeof available !== "boolean") throw new TypeError("Availability must be a boolean");
    return schedule(delayMs, () => clock.setAvailable(available));
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const handle of scheduled.keys()) clock.clearTimeout(handle);
    scheduled.clear();
  }

  return Object.freeze({
    isAvailable: () => clock.isAvailable(),
    setAvailable: (available) => clock.setAvailable(available),
    now: currentWallMs,
    nowMs: currentWallMs,
    nowIso: () => new Date(currentWallMs()).toISOString(),
    nowDate: () => new Date(currentWallMs()),
    monotonicMs: () => clock.monotonicMs(),
    pendingCount: () => clock.pendingCount(),
    setTimeout: (callback, delayMs, ...args) => clock.setTimeout(callback, delayMs, ...args),
    clearTimeout: (handle) => clock.clearTimeout(handle),
    setInterval: (callback, intervalMs, ...args) => clock.setInterval(callback, intervalMs, ...args),
    clearInterval: (handle) => clock.clearInterval(handle),
    advanceBy: (deltaMs) => clock.advanceBy(deltaMs),
    advanceByAsync: (deltaMs) => clock.advanceByAsync(deltaMs),
    runNext: () => clock.runNext(),
    runNextAsync: () => clock.runNextAsync(),
    adjustBy,
    scheduleAdjustment,
    scheduleAvailability,
    dispose,
  });
}
