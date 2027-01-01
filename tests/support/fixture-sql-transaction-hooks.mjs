/**
 * Deterministic fixture coordinator for work deferred until a simulated SQL
 * transaction has a known outcome. It makes no SQL durability claims.
 */
export class FixtureSqlCallbackError extends AggregateError {
  constructor(failures) {
    super(
      failures.map(({ error }) => error),
      "One or more after-commit fixture callbacks failed",
    );
    this.name = "FixtureSqlCallbackError";
    this.callbackIndexes = Object.freeze(failures.map(({ index }) => index));
  }
}

export function createFixtureSqlTransactionHooks({ beforeDispatch = () => {} } = {}) {
  if (typeof beforeDispatch !== "function") {
    throw new TypeError("beforeDispatch must be a function");
  }

  let state = "registering";
  let callbacks = [];
  let dispatchPromise;
  let resolveDisposed;
  const disposedSignal = new Promise((resolve) => {
    resolveDisposed = resolve;
  });

  function register(callback) {
    if (typeof callback !== "function") throw new TypeError("callback must be a function");
    if (!["registering", "unknown", "commit_confirmed", "dispatching"].includes(state)) {
      throw new Error(`Cannot register a callback while transaction outcome is ${state}`);
    }
    callbacks.push(callback);
  }

  function markOutcomeUnknown() {
    if (state !== "registering") {
      throw new Error(`Cannot mark transaction outcome unknown while state is ${state}`);
    }
    state = "unknown";
    return Object.freeze({ outcome: "unknown", callbacksPending: callbacks.length });
  }

  function confirmRollback() {
    if (state !== "registering" && state !== "unknown") {
      throw new Error(`Cannot confirm rollback while state is ${state}`);
    }
    const suppressed = callbacks.length;
    callbacks = [];
    state = "rolled_back";
    return Object.freeze({ outcome: "rolled_back", suppressed });
  }

  async function drainAfterCommit() {
    const barrier = Promise.resolve().then(() => beforeDispatch());
    const gate = await Promise.race([
      barrier.then(() => "released"),
      disposedSignal.then(() => "disposed"),
    ]);
    if (gate === "disposed" || state === "disposed") {
      return Object.freeze({ outcome: "disposed", dispatched: 0 });
    }

    state = "dispatching";
    let dispatched = 0;
    const failures = [];
    while (callbacks.length > 0 && state === "dispatching") {
      const callback = callbacks.shift();
      const index = dispatched;
      dispatched += 1;
      try {
        await callback();
      } catch (error) {
        failures.push({ index, error });
      }
    }
    callbacks = [];
    if (state === "disposed") {
      return Object.freeze({ outcome: "disposed", dispatched });
    }
    state = "committed";
    if (failures.length > 0) throw new FixtureSqlCallbackError(failures);
    return Object.freeze({ outcome: "committed", dispatched });
  }

  function confirmCommit() {
    if (dispatchPromise) return dispatchPromise;
    if (state !== "registering" && state !== "unknown") {
      throw new Error(`Cannot confirm commit while state is ${state}`);
    }
    state = "commit_confirmed";
    dispatchPromise = drainAfterCommit();
    return dispatchPromise;
  }

  function dispose() {
    if (state === "disposed") return;
    state = "disposed";
    callbacks = [];
    resolveDisposed();
  }

  return Object.freeze({
    register,
    markOutcomeUnknown,
    confirmRollback,
    confirmCommit,
    dispose,
    get state() {
      return state;
    },
  });
}
