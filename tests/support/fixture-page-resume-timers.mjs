const MAX_PAGE_TIMERS = 4096;

/**
 * Make two independently suspendable synthetic pages and an active observer.
 * The clock driver controls simulated time; this helper makes no browser
 * scheduling claims. A suspended page retains expired callbacks until resume,
 * which delivers them synchronously at the current clock time in clock order.
 */
export function createPageResumeTimers(clock) {
  function makeOwner({ suspendable }) {
    const pending = new Map();
    const overdue = new Set();
    let state = "active";
    let draining = false;

    function deliver(handle) {
      const entry = pending.get(handle);
      if (!entry) return;
      pending.delete(handle);
      overdue.delete(handle);
      entry.callback({ dueTime: entry.dueTime, deliveredAt: clock.nowMs() });
    }

    function clearTimeout(handle) {
      if (!pending.delete(handle)) return;
      if (!overdue.delete(handle)) clock.clearTimeout(handle);
    }

    const owner = {
      get state() {
        return state;
      },

      pendingCount() {
        return pending.size;
      },

      setTimeout(callback, milliseconds = 0) {
        if (state === "disposed") throw new Error("Timer owner disposed");
        if (typeof callback !== "function") throw new TypeError("Invalid timer callback");
        if (pending.size >= MAX_PAGE_TIMERS) throw new RangeError("Timer capacity exceeded");

        const dueTime = clock.nowMs() + milliseconds;
        let handle;
        handle = clock.setTimeout(() => {
          if (state === "suspended") overdue.add(handle);
          else deliver(handle);
        }, milliseconds);
        pending.set(handle, { callback, dueTime });
        return handle;
      },

      clearTimeout,

      dispose() {
        if (state === "disposed") return;
        state = "disposed";
        for (const handle of pending.keys()) clearTimeout(handle);
      },
    };

    if (suspendable) {
      owner.suspend = () => {
        if (state === "active") state = "suspended";
      };

      owner.resume = () => {
        if (state !== "suspended" || draining) return;
        state = "active";
        draining = true;
        try {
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
      };
    }

    return Object.freeze(owner);
  }

  const pageA = makeOwner({ suspendable: true });
  const pageB = makeOwner({ suspendable: true });
  const observer = makeOwner({ suspendable: false });
  let disposed = false;

  return Object.freeze({
    pageA,
    pageB,
    observer,
    teardown() {
      if (disposed) return;
      disposed = true;
      pageA.dispose();
      pageB.dispose();
      observer.dispose();
    },
  });
}
