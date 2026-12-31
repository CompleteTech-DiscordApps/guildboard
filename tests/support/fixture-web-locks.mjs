import { AsyncLocalStorage } from "node:async_hooks";

const MAX_PENDING_LIMIT = 1_024;
function abortError(message = "The lock request was cancelled") {
  return new DOMException(message, "AbortError");
}

function quotaError() {
  return new DOMException("The lock queue is full", "QuotaExceededError");
}

function validateName(name) {
  if (typeof name !== "string" || name.length === 0) {
    throw new TypeError("Lock name must be a non-empty string");
  }
}

function parseArguments(options, callback) {
  if (typeof options === "function") {
    callback = options;
    options = {};
  }
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Lock options must be an object");
  }
  if (typeof callback !== "function") {
    throw new TypeError("Lock callback must be a function");
  }
  for (const key of Reflect.ownKeys(options)) {
    if (!["mode", "ifAvailable", "signal"].includes(key)) {
      throw new TypeError(`Unknown lock option: ${String(key)}`);
    }
  }
  const mode = options.mode ?? "exclusive";
  if (mode !== "exclusive" && mode !== "shared") {
    throw new TypeError("Lock mode must be 'exclusive' or 'shared'");
  }
  if (options.ifAvailable !== undefined && typeof options.ifAvailable !== "boolean") {
    throw new TypeError("ifAvailable must be a boolean");
  }
  const signal = options.signal;
  if (signal !== undefined &&
      (signal === null || typeof signal.aborted !== "boolean" ||
       typeof signal.addEventListener !== "function" || typeof signal.removeEventListener !== "function")) {
    throw new TypeError("signal must be an AbortSignal");
  }
  return { mode, ifAvailable: options.ifAvailable === true, signal, callback };
}

/**
 * Create an isolated, deterministic, in-memory lock manager for tests.
 * Callbacks own locks until their returned values settle. Queued requests
 * use FIFO admission, with a contiguous leading cohort of shared readers.
 */
export function createWebLockManager({ maxPending = 64 } = {}) {
  if (!Number.isSafeInteger(maxPending) || maxPending < 1 || maxPending > MAX_PENDING_LIMIT) {
    throw new RangeError(`maxPending must be an integer from 1 to ${MAX_PENDING_LIMIT}`);
  }

  const ownership = new AsyncLocalStorage();
  const locks = new Map();
  let pending = 0;
  let closed = false;

  function stateFor(name, create = false) {
    let state = locks.get(name);
    if (!state && create) {
      state = { readers: 0, writer: false, queue: [], ownerTokens: new Set() };
      locks.set(name, state);
    }
    return state;
  }

  function maybeDelete(name, state) {
    if (!state.writer && state.readers === 0 && state.queue.length === 0) {
      locks.delete(name);
    }
  }

  function release(name, state, mode) {
    if (mode === "shared") state.readers--;
    else state.writer = false;
    pump(name, state);
    maybeDelete(name, state);
  }

  function releaseRoot(name, state, root, mode) {
    if (root.released) return;
    root.settled = true;
    if ([...state.ownerTokens].some((token) => token.root === root)) return;
    root.released = true;
    release(name, state, root.mode ?? mode);
  }

  function settleQueued(entry, error) {
    const state = entry.state;
    const index = state.queue.indexOf(entry);
    if (index < 0) return false;
    state.queue.splice(index, 1);
    pending--;
    entry.status = "settled";
    if (entry.signal && entry.onAbort) {
      entry.signal.removeEventListener("abort", entry.onAbort);
      entry.onAbort = undefined;
    }
    entry.reject(error);
    maybeDelete(entry.name, state);
    return true;
  }

  function invoke(name, state, entry, mode, lockValue) {
    entry.status = "active";
    if (entry.signal && entry.onAbort) {
      entry.signal.removeEventListener("abort", entry.onAbort);
      entry.onAbort = undefined;
    }
    const parent = ownership.getStore();
    const root = entry.reentrant
      ? parent.get(name).token.root
      : { mode, settled: false, released: false };
    const token = { live: true, root };
    state.ownerTokens.add(token);
    const scope = new Map(parent ?? []);
    scope.set(name, {
      mode: parent?.get(name)?.mode === "exclusive" || mode === "exclusive" ? "exclusive" : "shared",
      token,
    });
    const finish = () => {
      token.live = false;
      state.ownerTokens.delete(token);
      if (root.settled && ![...state.ownerTokens].some((owner) => owner.root === root)) {
        releaseRoot(name, state, root, mode);
      }
    };
    Promise.resolve().then(() => ownership.run(scope, () => entry.callback(lockValue))).then(
      (value) => {
        finish();
        entry.resolve(value);
        if (!entry.reentrant) releaseRoot(name, state, root, mode);
      },
      (error) => {
        finish();
        entry.reject(error);
        if (!entry.reentrant) releaseRoot(name, state, root, mode);
      },
    );
  }

  function grant(name, state, entry) {
    if (entry.mode === "shared") state.readers++;
    else state.writer = true;
    invoke(name, state, entry, entry.mode, Object.freeze({ name, mode: entry.mode }));
  }

  function pump(name, state) {
    if (closed || state.writer || state.queue.length === 0) return;
    if (state.readers > 0) {
      while (state.queue[0]?.mode === "shared") {
        const entry = state.queue.shift();
        pending--;
        grant(name, state, entry);
      }
      return;
    }
    if (state.queue[0].mode === "exclusive") {
      const entry = state.queue.shift();
      pending--;
      grant(name, state, entry);
      return;
    }
    while (state.queue[0]?.mode === "shared") {
      const entry = state.queue.shift();
      pending--;
      grant(name, state, entry);
    }
  }

  function request(name, options, callback) {
    validateName(name);
    const parsed = parseArguments(options, callback);
    const { mode, ifAvailable, signal } = parsed;
    if (closed) return Promise.reject(abortError("The lock manager has been torn down"));
    if (signal?.aborted) return Promise.reject(abortError());

    const parent = ownership.getStore();
    const owner = parent?.get(name);
    const ownedState = stateFor(name);
    if (owner?.token.live && ownedState?.ownerTokens.has(owner.token)) {
      if (owner.mode === "shared" && mode === "exclusive") {
        return Promise.reject(new TypeError("A shared lock cannot be reentered as exclusive"));
      }
      return new Promise((resolve, reject) => {
        invoke(name, ownedState, {
          callback: parsed.callback,
          resolve,
          reject,
          mode,
          reentrant: true,
          status: "active",
        }, mode, Object.freeze({ name, mode }));
      });
    }

    const state = stateFor(name, true);
    const canGrant = state.queue.length === 0 && !state.writer &&
      (mode === "shared" || state.readers === 0);
    const entry = {
      name,
      state,
      mode,
      callback: parsed.callback,
      signal,
      resolve: undefined,
      reject: undefined,
      status: canGrant ? "active" : "queued",
      reentrant: false,
      onAbort: undefined,
    };
    const promise = new Promise((resolve, reject) => {
      entry.resolve = resolve;
      entry.reject = reject;
    });

    if (canGrant) {
      grant(name, state, entry);
      return promise;
    }
    if (ifAvailable) {
      entry.status = "active";
      Promise.resolve().then(() => parsed.callback(null)).then(entry.resolve, entry.reject);
      maybeDelete(name, state);
      return promise;
    }
    if (pending >= maxPending) {
      maybeDelete(name, state);
      return Promise.reject(quotaError());
    }

    pending++;
    state.queue.push(entry);
    if (signal) {
      entry.onAbort = () => {
        if (settleQueued(entry, abortError())) pump(name, state);
      };
      signal.addEventListener("abort", entry.onAbort, { once: true });
      // Close the admission-to-listener race for signals implemented by test doubles.
      if (signal.aborted) entry.onAbort();
    }
    return promise;
  }

  function pendingCount(name) {
    if (name !== undefined) {
      validateName(name);
      return Math.min(stateFor(name)?.queue.length ?? 0, maxPending);
    }
    return Math.min(pending, maxPending);
  }

  function teardown() {
    if (closed) return Promise.resolve();
    closed = true;
    for (const [name, state] of locks) {
      for (const entry of [...state.queue]) settleQueued(entry, abortError("The lock manager has been torn down"));
      state.queue.length = 0;
      maybeDelete(name, state);
    }
    pending = 0;
    return Promise.resolve();
  }

  return Object.freeze({ request, pendingCount, queueCount: pendingCount, teardown });
}
