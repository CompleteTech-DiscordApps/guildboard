const DEFAULT_MAX_WAITERS = 256;

export class PoolError extends Error {
  constructor(code, message = code) {
    super(message);
    this.name = "PoolError";
    this.code = code;
  }
}

function integerInRange(value, min, max, message) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(message);
  }
  return value;
}

export function createConnectionPool({ capacity, clock, maxWaiters = DEFAULT_MAX_WAITERS } = {}) {
  integerInRange(capacity, 1, 1_024, "Invalid pool capacity");
  integerInRange(maxWaiters, 0, 65_536, "Invalid waiter bound");
  if (
    !clock ||
    typeof clock.nowMs !== "function" ||
    typeof clock.setTimeout !== "function" ||
    typeof clock.clearTimeout !== "function"
  ) {
    throw new TypeError("A test clock is required");
  }

  const handles = Array.from({ length: capacity }, (_, index) => ({
    id: index + 1,
    state: "idle",
    generation: 0,
  }));
  const waiters = [];
  let closed = false;

  function counts() {
    let idle = 0;
    let checkedOut = 0;
    let retired = 0;
    for (const handle of handles) {
      if (handle.state === "idle") idle++;
      else if (handle.state === "checkedOut") checkedOut++;
      else retired++;
    }
    return Object.freeze({
      capacity,
      waiting: waiters.length,
      idle,
      checkedOut,
      retired,
      closed,
    });
  }

  function detach(waiter) {
    if (waiter.timer !== undefined) {
      clock.clearTimeout(waiter.timer);
      waiter.timer = undefined;
    }
    if (waiter.signal && waiter.onAbort) {
      waiter.signal.removeEventListener("abort", waiter.onAbort);
      waiter.onAbort = undefined;
    }
  }

  function removeWaiter(waiter) {
    const index = waiters.indexOf(waiter);
    if (index < 0) return false;
    waiters.splice(index, 1);
    detach(waiter);
    return true;
  }

  function rejectWaiter(waiter, code) {
    if (!removeWaiter(waiter)) return false;
    waiter.reject(new PoolError(code));
    return true;
  }

  function checkout(handle) {
    handle.state = "checkedOut";
    handle.generation++;
    const generation = handle.generation;
    const lease = Object.freeze({
      handle: Object.freeze({ id: handle.id }),
      generation,
      release() {
        return returnLease(handle, generation, false);
      },
      discard() {
        return returnLease(handle, generation, true);
      },
    });
    return lease;
  }

  function handoff(handle) {
    while (!closed && waiters.length > 0) {
      const waiter = waiters[0];
      if (waiter.signal?.aborted) {
        rejectWaiter(waiter, "ABORTED");
        continue;
      }
      // At equality, timeout wins even when release is the timer callback that
      // caused the clock to reach this deadline.
      if (waiter.deadline !== undefined && clock.nowMs() >= waiter.deadline) {
        rejectWaiter(waiter, "TIMEOUT");
        continue;
      }
      removeWaiter(waiter);
      waiter.resolve(checkout(handle));
      return true;
    }
    return false;
  }

  function rejectExhaustedWaiters() {
    if (handles.some((handle) => handle.state !== "retired")) return;
    for (const waiter of [...waiters]) rejectWaiter(waiter, "EXHAUSTED");
  }

  function returnLease(handle, generation, discard) {
    if (handle.state !== "checkedOut" || handle.generation !== generation) return false;
    if (closed || discard) {
      handle.state = "retired";
      if (!closed) rejectExhaustedWaiters();
      return true;
    }
    handle.state = "idle";
    if (handoff(handle)) return true;
    return true;
  }

  function acquire({ timeoutMs, signal } = {}) {
    if (closed) return Promise.reject(new PoolError("SHUTDOWN"));
    if (signal !== undefined &&
        (typeof signal?.addEventListener !== "function" || typeof signal?.removeEventListener !== "function" || typeof signal.aborted !== "boolean")) {
      return Promise.reject(new TypeError("Invalid abort signal"));
    }
    if (signal?.aborted) return Promise.reject(new PoolError("ABORTED"));
    if (timeoutMs !== undefined) {
      try {
        integerInRange(timeoutMs, 0, 2_147_483_647, "Invalid acquisition timeout");
        if (clock.nowMs() + timeoutMs > Number.MAX_SAFE_INTEGER) {
          throw new RangeError("Invalid acquisition deadline");
        }
      } catch (error) {
        return Promise.reject(error);
      }
    }
    const idle = handles.find((handle) => handle.state === "idle");
    if (idle) return Promise.resolve(checkout(idle));
    if (handles.every((handle) => handle.state === "retired")) {
      return Promise.reject(new PoolError("EXHAUSTED"));
    }
    if (timeoutMs === 0) return Promise.reject(new PoolError("TIMEOUT"));
    if (waiters.length >= maxWaiters) return Promise.reject(new PoolError("QUEUE_FULL"));

    return new Promise((resolve, reject) => {
      const waiter = {
        resolve,
        reject,
        signal,
        deadline: timeoutMs === undefined ? undefined : clock.nowMs() + timeoutMs,
      };
      waiters.push(waiter);
      try {
        if (timeoutMs !== undefined) {
          waiter.timer = clock.setTimeout(() => rejectWaiter(waiter, "TIMEOUT"), timeoutMs);
        }
        if (signal) {
          waiter.onAbort = () => rejectWaiter(waiter, "ABORTED");
          signal.addEventListener("abort", waiter.onAbort, { once: true });
        }
      } catch (error) {
        removeWaiter(waiter);
        reject(error);
      }
    });
  }

  function shutdown() {
    if (closed) return false;
    closed = true;
    for (const waiter of [...waiters]) rejectWaiter(waiter, "SHUTDOWN");
    for (const handle of handles) {
      if (handle.state === "idle") handle.state = "retired";
    }
    return true;
  }

  return Object.freeze({ acquire, shutdown, counts });
}
