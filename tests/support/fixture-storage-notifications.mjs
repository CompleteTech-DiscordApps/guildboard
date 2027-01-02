import { createBrowserStorage } from "./browser-storage.mjs";

/**
 * One synthetic partition. Give independent partitions separate backing Maps.
 * Only writes through openTab(label, listener).storage generate notices.
 * maxPending bounds individual deliveries (1 to 4096, default 128). A change
 * costs one slot per other live, allowed tab in registration order. A clear
 * sends one all-null notice per peer. If the change cannot fit, it throws
 * RangeError before touching storage or the queue. Deliver pending work or
 * dispose a recipient before retrying.
 *
 * Each deliverOne() consumes one notice in FIFO order, even
 * if its listener throws. Listener writes join the tail for a later call.
 * Disposal releases pending deliveries to the disposed tabs and leaves the
 * caller's Map intact. No browser globals, timers or persistent state are used.
 */
export function createFixtureStorageNotifications({
  backingStore = new Map(),
  quotaUnits,
  maxPending = 128,
} = {}) {
  if (!Number.isSafeInteger(maxPending) || maxPending < 1 || maxPending > 4_096) {
    throw new RangeError("Invalid storage notice capacity");
  }

  const tabs = new Map();
  let pending = [];
  let delivering = false;
  let disposed = false;

  function openTab(label, listener, { accessAllowed = true } = {}) {
    if (disposed) throw new Error("Storage partition is disposed");
    if (typeof label !== "string" || !label || label.length > 128 || tabs.has(label)) {
      throw new TypeError("Invalid or duplicate storage tab label");
    }
    if (typeof listener !== "function") throw new TypeError("Invalid storage listener");

    const store = createBrowserStorage({ backingStore, quotaUnits, accessAllowed });
    const tab = { listener: accessAllowed ? listener : null };
    tabs.set(label, tab);

    function current() {
      if (tabs.get(label) !== tab) throw new Error("Storage tab is disposed");
      return store;
    }

    // Conversion can run user code. Check the tab before conversion and
    // recheck it before reading or applying the resulting change.
    function normalize(input) {
      current();
      return String(input);
    }

    function change(key, newValue, apply) {
      const area = current();
      const oldValue = key === null ? null : area.getItem(key);
      const changed = key === null ? area.length > 0 : oldValue !== newValue;
      if (!changed) return apply();

      const recipients = [];
      for (const peer of tabs.values()) {
        if (peer === tab || !peer.listener) continue;
        if (pending.length + recipients.length >= maxPending) {
          throw new RangeError("Storage notice capacity exceeded");
        }
        recipients.push(peer);
      }

      // Let the storage double enforce its quota before publishing anything.
      apply();
      for (const recipient of recipients) {
        const notice = Object.freeze({ key, oldValue, newValue });
        pending.push({ recipient, notice });
      }
    }

    const storage = Object.freeze({
      get length() {
        return current().length;
      },
      key(index) {
        return current().key(index);
      },
      getItem(key) {
        const name = normalize(key);
        return current().getItem(name);
      },
      setItem(key, value) {
        const name = normalize(key);
        const text = normalize(value);
        change(name, text, () => store.setItem(name, text));
      },
      removeItem(key) {
        const name = normalize(key);
        change(name, null, () => store.removeItem(name));
      },
      clear() {
        change(null, null, store.clear);
      },
    });

    return Object.freeze({
      // Denied operations must fail in the storage double before coercion.
      storage: accessAllowed ? storage : store,
      dispose() {
        if (tabs.get(label) !== tab) return;
        tabs.delete(label);
        pending = pending.filter(({ recipient }) => recipient !== tab);
      },
    });
  }

  return Object.freeze({
    openTab,
    get pendingCount() {
      return pending.length;
    },
    deliverOne() {
      if (delivering) throw new Error("Recursive storage delivery is not allowed");
      if (!pending.length) return false;
      const { recipient, notice } = pending.shift();
      const { listener } = recipient;
      delivering = true;
      try {
        listener(notice);
        return true;
      } finally {
        delivering = false;
      }
    },
    dispose() {
      disposed = true;
      tabs.clear();
      pending.length = 0;
    },
  });
}
