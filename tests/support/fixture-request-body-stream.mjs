import { isUint8Array } from "node:util/types";

const MAX_CHUNKS = 4_096;
const LIMITS = { maxQueuedBytes: 1_048_576, maxQueuedChunks: 64 };
const DONE = Object.freeze({ done: true, value: undefined });

function readLimits(options) {
  if (
    options === null ||
    typeof options !== "object" ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(options))
  ) {
    throw new TypeError("Invalid request body fixture options");
  }
  const limits = { ...LIMITS };
  for (const key of Reflect.ownKeys(options)) {
    const field = Object.getOwnPropertyDescriptor(options, key);
    if (!Object.hasOwn(LIMITS, key) || !field.enumerable || !Object.hasOwn(field, "value")) {
      throw new TypeError("Invalid request body fixture option");
    }
    const limit = field.value;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > LIMITS[key]) {
      throw new RangeError("Invalid request body fixture bound");
    }
    limits[key] = limit;
  }
  return limits;
}

/** One synthetic producer and a single shared cursor. No pulls or timers run in the background. */
export function createFixtureRequestBodyStream(options = {}) {
  const { maxQueuedBytes, maxQueuedChunks } = readLimits(options);
  const queue = [];
  const state = { reads: 0, chunks: 0, bytes: 0, queuedBytes: 0, cleanups: 0, terminal: undefined };
  let pending;
  let ending = false;
  let finished = false;

  function cleanup(kind) {
    queue.length = 0;
    state.queuedBytes = 0;
    state.terminal = kind;
    state.cleanups++;
  }

  // Match at most one pull. A graceful end keeps the queued tail available to the reader.
  function flush() {
    if (pending && queue.length) {
      const value = queue.shift();
      state.queuedBytes -= value.byteLength;
      state.bytes += value.byteLength;
      state.chunks++;
      pending.resolve({ done: false, value });
      pending = undefined;
    }
    if (ending && !queue.length && !state.terminal) cleanup("end");
    if (pending && state.terminal) {
      finished = true;
      if (state.terminal === "failure") {
        pending.reject(new Error("Scripted request body failure"));
      } else if (state.terminal === "cancel") {
        pending.reject(new DOMException("Scripted request body cancellation", "AbortError"));
      } else {
        pending.resolve(DONE);
      }
      pending = undefined;
    }
  }

  function stop(kind) {
    if (state.terminal) return false;
    cleanup(kind);
    flush();
    return true;
  }

  const body = Object.freeze({
    [Symbol.asyncIterator]() {
      return this;
    },
    next() {
      if (finished) return Promise.resolve(DONE);
      if (pending) return Promise.reject(new TypeError("A request body read is already pending"));
      state.reads++;
      const read = Promise.withResolvers();
      pending = read;
      flush();
      return read.promise;
    },
    async return() {
      stop("return");
      finished = true;
      return DONE;
    },
  });

  return Object.freeze({
    body,
    enqueue(chunk) {
      if (ending || state.terminal) return false;
      if (!isUint8Array(chunk)) throw new TypeError("Request body chunks must be Uint8Array views");
      // Measure the actual view before copying, even if a producer shadows byteLength.
      const length = Reflect.get(Uint8Array.prototype, "byteLength", chunk);
      if (
        queue.length >= maxQueuedChunks ||
        state.chunks + queue.length >= MAX_CHUNKS ||
        length > maxQueuedBytes - state.queuedBytes
      ) {
        throw new RangeError("Request body fixture limit exceeded");
      }
      // Allocate only the checked length and snapshot even for a waiting reader.
      const copy = new Uint8Array(length);
      copy.set(chunk);
      queue.push(copy);
      state.queuedBytes += length;
      flush();
      return true;
    },
    end() {
      if (ending || state.terminal) return false;
      ending = true;
      flush();
      return true;
    },
    fail: () => !ending && stop("failure"),
    cancel: () => stop("cancel"),
    observe: () => Object.freeze({ ...state, pending: pending ? 1 : 0 }),
  });
}
