const DEFAULT_MAX_PENDING = 4_096;
const MAX_PENDING = 65_536;

function validateBound(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_PENDING) {
    throw new RangeError("Invalid idle queue capacity");
  }
  return value;
}

function validateMilliseconds(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Invalid ${label}`);
  }
  return value;
}

export function createIdleDeadlineQueue(clock, { maxPending = DEFAULT_MAX_PENDING } = {}) {
  if (typeof clock?.nowMs !== "function") throw new TypeError("A test clock is required");
  validateBound(maxPending);

  const pending = new Map();
  let nextId = 0;
  let nextSequence = 0;

  function requestIdleCallback(callback, { timeout } = {}) {
    if (typeof callback !== "function") throw new TypeError("Idle callback must be a function");
    if (timeout !== undefined) validateMilliseconds(timeout, "idle timeout");
    if (pending.size >= maxPending) throw new RangeError("Idle queue capacity exceeded");
    const now = validateMilliseconds(clock.nowMs(), "clock time");
    if (timeout !== undefined && now + timeout > Number.MAX_SAFE_INTEGER) {
      throw new RangeError("Idle timeout is out of range");
    }
    const handle = Object.freeze(Object.assign(Object.create(null), { id: ++nextId }));
    pending.set(handle, {
      handle,
      callback,
      deadline: timeout === undefined ? undefined : now + timeout,
      sequence: ++nextSequence,
    });
    return handle;
  }

  function cancelIdleCallback(handle) {
    return pending.delete(handle);
  }

  function runTurn({ budgetMs, maxCallbacks = 50 } = {}) {
    validateMilliseconds(budgetMs, "frame budget");
    validateBound(maxCallbacks);
    const turnLimit = nextId;
    let remaining = budgetMs;
    let callbacksRun = 0;
    const errors = [];

    while (callbacksRun < maxCallbacks) {
      const now = validateMilliseconds(clock.nowMs(), "clock time");
      let selected;
      for (const task of pending.values()) {
        if (task.handle.id > turnLimit) continue;
        const expired = task.deadline !== undefined && task.deadline <= now;
        if (!expired && remaining === 0) continue;
        if (
          selected === undefined ||
          (expired && !(selected.deadline !== undefined && selected.deadline <= now)) ||
          (expired === (selected.deadline !== undefined && selected.deadline <= now) &&
            ((expired && task.deadline < selected.deadline) ||
              (task.deadline === selected.deadline && task.sequence < selected.sequence)))
        ) {
          selected = task;
        }
      }
      if (!selected) break;
      pending.delete(selected.handle);
      callbacksRun += 1;
      const didTimeout = selected.deadline !== undefined && selected.deadline <= now;
      const deadline = Object.freeze({
        didTimeout,
        timeRemaining: () => (didTimeout ? 0 : remaining),
        consume(milliseconds) {
          validateMilliseconds(milliseconds, "consumed frame budget");
          remaining = Math.max(0, remaining - milliseconds);
          return remaining;
        },
      });
      try {
        selected.callback(deadline);
      } catch (error) {
        errors.push(error);
      }
    }

    return Object.freeze({
      callbacksRun,
      remainingTimeMs: remaining,
      pendingCount: pending.size,
      errors: Object.freeze(errors),
    });
  }

  return Object.freeze({
    requestIdleCallback,
    cancelIdleCallback,
    runTurn,
    pendingCount: () => pending.size,
    clear: () => {
      const cleared = pending.size;
      pending.clear();
      return cleared;
    },
  });
}
