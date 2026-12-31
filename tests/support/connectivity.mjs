/** Create one isolated browser connectivity context backed by a deterministic clock. */
export function createConnectivityFixture({ clock, initialOnline = false } = {}) {
  if (
    typeof clock !== "object" ||
    clock === null ||
    typeof clock.setTimeout !== "function" ||
    typeof clock.clearTimeout !== "function"
  ) {
    throw new TypeError("A test clock is required");
  }
  if (typeof initialOnline !== "boolean") {
    throw new TypeError("Initial connectivity must be a boolean");
  }

  let online = initialOnline;
  let nextId = 0;
  const listeners = new Map();
  const queued = new Map();

  return Object.freeze({
    isOnline() {
      return online;
    },

    subscribe(listener) {
      if (typeof listener !== "function") {
        throw new TypeError("Connectivity listener must be a function");
      }
      const id = ++nextId;
      listeners.set(id, listener);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        listeners.delete(id);
      };
    },

    queueChange(nextOnline, delayMs = 0) {
      if (typeof nextOnline !== "boolean") {
        throw new TypeError("Connectivity change must be a boolean");
      }
      const id = ++nextId;
      let handle;
      handle = clock.setTimeout(() => {
        queued.delete(id);
        online = nextOnline;
        for (const [listenerId, listener] of [...listeners]) {
          if (listeners.has(listenerId)) listener(online);
        }
      }, delayMs);
      queued.set(id, handle);
      return () => {
        const pending = queued.get(id);
        if (pending === undefined) return;
        queued.delete(id);
        clock.clearTimeout(pending);
      };
    },

    pendingCount() {
      return queued.size;
    },
  });
}
