let nextRegistryId = 0;

/**
 * Create an isolated object URL registry for an injected preview consumer.
 * The fake intentionally does not replace the host's browser globals.
 */
export function createObjectUrlDouble({ capacity = 64 } = {}) {
  if (!Number.isSafeInteger(capacity) || capacity < 1) {
    throw new RangeError("capacity must be a positive safe integer");
  }

  if (!Number.isSafeInteger(nextRegistryId + 1)) {
    throw new RangeError("object URL registry identifiers exhausted");
  }
  const registryId = ++nextRegistryId;
  const handlePrefix = `blob:synthetic/${registryId}/`;
  const registry = new Map();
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
      if (nextHandle >= Number.MAX_SAFE_INTEGER) {
        throw new RangeError("object URL handle identifiers exhausted");
      }
      const handle = `${handlePrefix}${++nextHandle}`;
      registry.set(handle, blob);
      allocations += 1;
      return handle;
    },

    revokeObjectURL(handle) {
      revocationCalls += 1;
      if (registry.delete(handle)) {
        revocations += 1;
      } else if (wasIssuedHere(handle)) {
        repeatedRevocations += 1;
      }
    },
  });

  function wasIssuedHere(handle) {
    if (typeof handle !== "string" || !handle.startsWith(handlePrefix)) return false;
    const suffix = handle.slice(handlePrefix.length);
    const sequence = Number(suffix);
    return (
      Number.isSafeInteger(sequence) &&
      sequence > 0 &&
      sequence <= nextHandle &&
      String(sequence) === suffix
    );
  }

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
