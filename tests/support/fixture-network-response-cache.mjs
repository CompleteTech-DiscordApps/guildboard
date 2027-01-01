function isByteView(value) {
  return ArrayBuffer.isView(value);
}

function copyBytes(value) {
  return new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();
}

function requestError(code, message) {
  const error = new Error(message);
  error.name = "FixtureNetworkResponseCacheError";
  error.code = code;
  return error;
}

function validPart(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

/**
 * An explicitly scripted, in-memory response double for offline tests. It makes
 * no assumptions about browser caching, HTTP semantics, or product persistence.
 */
export function createFixtureNetworkResponseCache({ maxStoredBytes, maxPendingReads } = {}) {
  if (!Number.isSafeInteger(maxStoredBytes) || maxStoredBytes < 0) {
    throw new TypeError("maxStoredBytes must be a non-negative safe integer");
  }
  if (!Number.isSafeInteger(maxPendingReads) || maxPendingReads < 0) {
    throw new TypeError("maxPendingReads must be a non-negative safe integer");
  }

  const seeds = new Map();
  const previous = new Map();
  const pending = new Map();
  let requestCount = 0;
  let generationCount = 0;
  let disposed = false;

  function entryKey(namespace, key) {
    return `${namespace.length}:${namespace}${key}`;
  }

  function retainedBytes(extra = undefined) {
    const retained = new Set(seeds.values());
    for (const response of previous.values()) retained.add(response.bytes);
    for (const read of pending.values()) if (read.response) retained.add(read.response.bytes);
    if (extra) retained.add(extra);
    let total = 0;
    for (const bytes of retained) total += bytes.byteLength;
    return total;
  }

  function assertOpen() {
    if (disposed) throw requestError("DISPOSED", "Response fixture is disposed");
  }

  function seed(namespace, key, value) {
    assertOpen();
    if (!validPart(namespace) || !validPart(key) || !isByteView(value)) {
      throw new TypeError("A response seed needs a namespace, key, and byte view");
    }
    const id = entryKey(namespace, key);
    const bytes = copyBytes(value);
    const old = seeds.get(id);
    seeds.set(id, bytes);
    if (retainedBytes(bytes) > maxStoredBytes) {
      if (old) seeds.set(id, old);
      else seeds.delete(id);
      throw requestError("CAPACITY_EXHAUSTED", "Response fixture storage capacity is exhausted");
    }
    return true;
  }

  function read(namespace, key, { mode = "fresh", delay = false } = {}) {
    requestCount++;
    if (disposed) return Promise.reject(requestError("DISPOSED", "Response fixture is disposed"));
    if (!validPart(namespace) || !validPart(key) || !["fresh", "prior", "miss"].includes(mode)) {
      return Promise.reject(new TypeError("Invalid scripted response read"));
    }
    if (typeof delay !== "boolean") return Promise.reject(new TypeError("delay must be boolean"));
    if (delay && pending.size >= maxPendingReads) {
      return Promise.reject(requestError("PENDING_LIMIT", "Pending response read capacity is exhausted"));
    }

    const id = entryKey(namespace, key);
    let response;
    if (mode === "fresh") {
      const bytes = seeds.get(id);
      if (!bytes) return Promise.reject(requestError("SCRIPT_MISS", "No fresh response was seeded"));
      response = { bytes, generation: ++generationCount };
      previous.set(id, response);
    } else if (mode === "prior") {
      response = previous.get(id);
      if (!response) return Promise.reject(requestError("SCRIPT_MISS", "No prior response is available"));
    } else {
      response = null;
    }

    if (!delay) return Promise.resolve(response && {
      generation: response.generation,
      bytes: response.bytes.slice(),
    });

    return new Promise((resolve, reject) => {
      const readId = Object.freeze(Object.create(null));
      pending.set(readId, { response, resolve, reject });
    });
  }

  function complete(readId) {
    const read = pending.get(readId);
    if (!read) return false;
    pending.delete(readId);
    read.resolve(read.response && {
      generation: read.response.generation,
      bytes: read.response.bytes.slice(),
    });
    return true;
  }

  function evict(namespace, key) {
    assertOpen();
    if (!validPart(namespace) || !validPart(key)) throw new TypeError("Invalid response key");
    const id = entryKey(namespace, key);
    const removed = seeds.delete(id) || previous.delete(id);
    previous.delete(id);
    return removed;
  }

  function dispose() {
    if (disposed) return false;
    disposed = true;
    const outstanding = [...pending.values()];
    pending.clear();
    seeds.clear();
    previous.clear();
    for (const read of outstanding) {
      read.reject(requestError("DISPOSED", "Response fixture is disposed"));
    }
    return true;
  }

  return Object.freeze({
    seed,
    read,
    complete,
    evict,
    dispose,
    requestCount: () => requestCount,
    responseGenerationCount: () => generationCount,
    storedBytes: () => retainedBytes(),
    pendingReadCount: () => pending.size,
    pendingReadIds: () => [...pending.keys()],
  });
}
