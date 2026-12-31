const DEFAULT_MAX_BYTES = 1024 * 1024;
const DEFAULT_CHUNK_SIZE = 64 * 1024;

const EMPTY = 0;
const LOADING = 1;
const DONE = 2;

const validLimit = (value) => Number.isSafeInteger(value) && value >= 1 && value <= DEFAULT_MAX_BYTES;

/**
 * A test-only, caller-stepped FileReader subset for bounded synthetic Uint8Array inputs.
 * It supports read, progress, load, error, abort and loadend state transitions. It does
 * not access files, parse bytes, create URLs, or implement browser event scheduling.
 */
export function createFixtureFileReader({ maxBytes = DEFAULT_MAX_BYTES, chunkSize = DEFAULT_CHUNK_SIZE } = {}) {
  if (!validLimit(maxBytes) || !validLimit(chunkSize)) {
    throw new TypeError("Invalid fixture reader bounds");
  }

  const handlers = new Map([
    ["progress", new Set()],
    ["load", new Set()],
    ["error", new Set()],
    ["abort", new Set()],
    ["loadend", new Set()],
  ]);
  const properties = new Map();
  let readyState = EMPTY;
  let result = null;
  let error = null;
  let source = null;
  let loaded = 0;
  let operation = 0;

  const reader = {
    get readyState() {
      return readyState;
    },
    get result() {
      return result;
    },
    get error() {
      return error;
    },
    get busy() {
      return readyState === LOADING;
    },
    EMPTY,
    LOADING,
    DONE,
    onprogress: null,
    onload: null,
    onerror: null,
    onabort: null,
    onloadend: null,
    addEventListener(type, listener) {
      const listeners = handlers.get(type);
      if (!listeners || typeof listener !== "function") return;
      listeners.add(listener);
    },
    removeEventListener(type, listener) {
      handlers.get(type)?.delete(listener);
    },
    read(bytes) {
      if (readyState === LOADING) throw new DOMException("A read is already in progress", "InvalidStateError");
      if (!(bytes instanceof Uint8Array)) throw new TypeError("Fixture input must be a Uint8Array");
      if (bytes.byteLength > maxBytes) throw new RangeError("Fixture input exceeds its byte limit");

      operation++;
      source = new Uint8Array(bytes);
      loaded = 0;
      result = null;
      error = null;
      readyState = LOADING;
      return operation;
    },
    step() {
      if (readyState !== LOADING) return false;
      const current = operation;
      const total = source.byteLength;
      loaded = Math.min(total, loaded + chunkSize);
      dispatch("progress", current, { loaded, total, lengthComputable: true });
      if (current !== operation || readyState !== LOADING) return true;

      if (loaded === total) {
        const completed = source;
        source = null;
        readyState = DONE;
        result = completed.buffer.slice(completed.byteOffset, completed.byteOffset + completed.byteLength);
        dispatch("load", current, { loaded: total, total, lengthComputable: true });
        dispatch("loadend", current, { loaded: total, total, lengthComputable: true });
      }
      return true;
    },
    abort() {
      if (readyState !== LOADING) return false;
      const current = operation;
      const readLoaded = loaded;
      const total = source.byteLength;
      source = null;
      result = null;
      error = new DOMException("The read was aborted", "AbortError");
      readyState = DONE;
      dispatch("abort", current, { loaded: readLoaded, total, lengthComputable: true });
      dispatch("loadend", current, { loaded: readLoaded, total, lengthComputable: true });
      return true;
    },
    fail() {
      if (readyState !== LOADING) return false;
      const current = operation;
      const total = source.byteLength;
      source = null;
      result = null;
      error = new DOMException("The fixture read failed", "NotReadableError");
      readyState = DONE;
      dispatch("error", current, { loaded, total, lengthComputable: true });
      dispatch("loadend", current, { loaded, total, lengthComputable: true });
      return true;
    },
  };

  for (const type of handlers.keys()) {
    const property = `on${type}`;
    Object.defineProperty(reader, property, {
      enumerable: true,
      get: () => properties.get(type) ?? null,
      set: (listener) => {
        if (listener !== null && typeof listener !== "function") {
          throw new TypeError("Fixture event handler must be a function or null");
        }
        properties.set(type, listener);
      },
    });
  }

  function dispatch(type, eventOperation, detail) {
    const event = Object.freeze({
      type,
      target: reader,
      currentTarget: reader,
      ...detail,
    });
    const property = properties.get(type);
    if (property) property.call(reader, event);
    for (const listener of [...handlers.get(type)]) listener.call(reader, event);
    // Dispatch is tied to its operation. In particular, an older loadend after a new
    // read begins must not change that newer read's result, error, or busy state.
    return eventOperation === operation;
  }

  return Object.freeze(reader);
}
