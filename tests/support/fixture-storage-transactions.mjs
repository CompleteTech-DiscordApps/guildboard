function requireSafeByteCount(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a nonnegative safe integer`);
  }
}

function requireKey(key) {
  if (typeof key !== "string") {
    throw new TypeError("key must be a string");
  }
}

function copyBytes(value) {
  if (!(value instanceof Uint8Array)) {
    throw new TypeError("bytes must be a Uint8Array");
  }
  // Buffer.slice() shares storage. Copy the visible bytes into a plain Uint8Array.
  return new Uint8Array(value);
}

function copyEntries(source) {
  const result = new Map();
  for (const [key, value] of source) {
    requireKey(key);
    result.set(key, copyBytes(value));
  }
  return result;
}

function byteTotal(entries) {
  let total = 0;
  for (const value of entries.values()) {
    total += value.byteLength;
    if (!Number.isSafeInteger(total)) {
      throw new RangeError("totalBytes exceeds the safe integer range");
    }
  }
  return total;
}

function makeSnapshot(version, capacityBytes, entries) {
  const detached = copyEntries(entries);
  const totalBytes = byteTotal(detached);
  return Object.freeze({
    version,
    capacityBytes,
    totalBytes,
    get(key) {
      requireKey(key);
      const value = detached.get(key);
      return value === undefined ? undefined : copyBytes(value);
    },
    has(key) {
      requireKey(key);
      return detached.has(key);
    },
    keys() {
      return detached.keys();
    },
    entries() {
      return Array.from(detached, ([key, value]) => [key, copyBytes(value)]);
    },
  });
}

/**
 * Create an isolated byte store for testing atomic publication of related entries.
 * Each transaction commits a complete state derived from its detached starting snapshot.
 */
export function createFixtureStorageTransactions({ capacityBytes, initialEntries = [] }) {
  requireSafeByteCount(capacityBytes, "capacityBytes");
  let entries = copyEntries(initialEntries);
  let totalBytes = byteTotal(entries);
  if (totalBytes > capacityBytes) {
    throw new RangeError("initial entries exceed capacityBytes");
  }
  let version = 0;

  function snapshot() {
    return makeSnapshot(version, capacityBytes, entries);
  }

  function begin() {
    const baselineVersion = version;
    const baseline = copyEntries(entries);
    const staged = new Map();
    let active = true;
    let committing = false;

    function requireWritable() {
      if (!active) throw new Error("transaction is finalized");
      if (committing) throw new Error("commit in progress");
    }

    function finishAsRefused() {
      active = false;
      staged.clear();
      return false;
    }

    return Object.freeze({
      set(key, value) {
        requireWritable();
        requireKey(key);
        staged.set(key, copyBytes(value));
        return this;
      },
      delete(key) {
        requireWritable();
        requireKey(key);
        staged.set(key, undefined);
        return this;
      },
      commit({ beforePublish } = {}) {
        if (!active || committing) return false;
        if (version !== baselineVersion) return finishAsRefused();

        const finalEntries = copyEntries(baseline);
        for (const [key, value] of staged) {
          if (value === undefined) finalEntries.delete(key);
          else finalEntries.set(key, copyBytes(value));
        }
        const finalBytes = byteTotal(finalEntries);
        if (finalBytes > capacityBytes) return finishAsRefused();

        if (beforePublish !== undefined) {
          if (typeof beforePublish !== "function") {
            throw new TypeError("beforePublish must be a function");
          }
          // The hook can abort this transaction or commit a competing one.
          committing = true;
          try {
            beforePublish();
          } finally {
            committing = false;
          }
          if (!active) return false;
          if (version !== baselineVersion) return finishAsRefused();
        }

        entries = finalEntries;
        totalBytes = finalBytes;
        version += 1;
        active = false;
        staged.clear();
        return true;
      },
      abort() {
        if (!active) return false;
        active = false;
        staged.clear();
        return true;
      },
    });
  }

  return Object.freeze({
    begin,
    snapshot,
    get capacityBytes() {
      return capacityBytes;
    },
    get totalBytes() {
      return totalBytes;
    },
  });
}
