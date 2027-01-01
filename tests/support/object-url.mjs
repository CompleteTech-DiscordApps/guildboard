/**
 * Create an isolated object URL registry for an injected preview consumer.
 * The fake intentionally does not replace the host's browser globals.
 */
export function createObjectUrlDouble({ capacity = 64 } = {}) {
  if (!Number.isSafeInteger(capacity) || capacity < 1) {
    throw new RangeError("capacity must be a positive safe integer");
  }

  const registry = new Map();
  const issued = new Set();
  let nextHandle = 0;
  let allocations = 0;
  let resolutionAttempts = 0;
  let resolutions = 0;
  let revocationCalls = 0;
  let revocations = 0;
  let repeatedRevocations = 0;
  let teardownRevocations = 0;
  let disposed = false;

  const URL = Object.freeze({
    createObjectURL(blob) {
      if (disposed) throw new Error("document is disposed");
      if (!(blob instanceof Blob)) throw new TypeError("expected a Blob");
      if (registry.size >= capacity) {
        throw new RangeError(`object URL capacity ${capacity} exceeded`);
      }
      const handle = `blob:synthetic/${++nextHandle}`;
      registry.set(handle, blob);
      issued.add(handle);
      allocations += 1;
      return handle;
    },

    revokeObjectURL(handle) {
      revocationCalls += 1;
      if (registry.delete(handle)) {
        revocations += 1;
      } else if (issued.has(handle)) {
        repeatedRevocations += 1;
      }
    },
  });

  function resolve(handle) {
    resolutionAttempts += 1;
    const blob = disposed ? undefined : registry.get(handle);
    if (blob !== undefined) resolutions += 1;
    return blob;
  }

  function stats() {
    return Object.freeze({
      allocations,
      resolutionAttempts,
      resolutions,
      revocationCalls,
      revocations,
      repeatedRevocations,
      teardownRevocations,
      outstanding: registry.size,
      capacity,
      disposed,
    });
  }

  function assertNoOutstanding() {
    if (registry.size !== 0) {
      throw new Error(`${registry.size} outstanding object URL allocation(s)`);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    teardownRevocations += registry.size;
    registry.clear();
  }

  return Object.freeze({
    URL,
    resolve,
    stats,
    assertNoOutstanding,
    dispose,
    get disposed() {
      return disposed;
    },
  });
}
