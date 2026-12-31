// Expired timers leave the shared clock, so bound retained page work separately.
const MAX_PAGE_TIMERS = 4096;

/**
 * Controlled scheduling examples for createTestClock, without browser or Discord
 * timing claims. Only callbacks registered through this page can be suspended.
 * Promise jobs and explicit driver actions (including offline) still run.
 *
 * Advance the shared clock from the test driver. A timeout due at 5 while frozen
 * until 12 runs synchronously at 12 on resume. A timeout due at 15 stays on the
 * clock. The overdue batch has no microtask checkpoints. A new zero-delay timer
 * waits for the next clock step. Use advanceByAsync to interleave promise jobs
 * with active timers. Call ActivityReconnect.offline() to abort an SDK attempt
 * before permanently discarding its page.
 */
export function createPageFreeze(clock) {
  const pending = new Map();
  const overdue = new Set();
  let state = "active";
  let draining = false;

  function deliver(handle) {
    const callback = pending.get(handle);
    pending.delete(handle);
    overdue.delete(handle);
    callback();
  }

  function clearTimeout(handle) {
    if (!pending.delete(handle)) return;
    if (!overdue.delete(handle)) clock.clearTimeout(handle);
  }

  return Object.freeze({
    get state() {
      return state;
    },

    pendingCount() {
      return pending.size;
    },

    setTimeout(callback, milliseconds) {
      if (state === "discarded") throw new Error("Page discarded");
      if (typeof callback !== "function") throw new TypeError("Invalid page timer callback");
      if (pending.size >= MAX_PAGE_TIMERS) throw new RangeError("Page timer capacity exceeded");

      // The clock supplies delay validation and deadline/FIFO order, even while
      // suspended. Retain that order without ever advancing or resetting it.
      const handle = clock.setTimeout(() => {
        if (state === "suspended") overdue.add(handle);
        else deliver(handle);
      }, milliseconds);
      pending.set(handle, callback);
      return handle;
    },

    clearTimeout,

    suspend() {
      if (state === "active") state = "suspended";
    },

    resume() {
      if (state !== "suspended" || draining) return;
      state = "active";
      draining = true;
      try {
        // A live Set skips handles cleared by an earlier callback in this batch.
        for (const handle of overdue) {
          if (state !== "active") break;
          deliver(handle);
        }
      } catch (error) {
        if (state === "active") state = "suspended";
        throw error;
      } finally {
        draining = false;
      }
    },

    discard() {
      state = "discarded";
      for (const handle of pending.keys()) clearTimeout(handle);
    },
  });
}
