import { isProxy, isUint8Array } from "node:util/types";

import { ScriptedExecutorError } from "./scripted-executor.mjs";

function failure(code) {
  return Object.assign(new Error(`Fixture statement ${code}`), { code });
}

function validGate(gate) {
  return gate === undefined || gate instanceof Promise;
}

// Copy only own data properties before the asynchronous script match. Holes
// could skip a comparison and a getter could throw with the binding in its error.
function copyBindings(params) {
  if (isProxy(params) || !Array.isArray(params)) throw new TypeError("Invalid fixture bindings");
  const copy = [];
  for (let i = 0; i < params.length; i++) {
    const value = Object.getOwnPropertyDescriptor(params, i)?.value;
    if (isUint8Array(value)) copy.push(new Uint8Array(value));
    else if (value === null || ["string", "number", "bigint"].includes(typeof value))
      copy.push(value);
    else throw new TypeError("Invalid fixture binding");
  }
  return copy;
}

function executionFailure(error) {
  // Never forward a scripted error, its message, arbitrary code or cause.
  if (error instanceof ScriptedExecutorError) {
    const code = Object.getOwnPropertyDescriptor(error, "code")?.value;
    if (["SCRIPT_MISMATCH", "UNEXPECTED_CALL", "CLOSED"].includes(code)) return failure(code);
  }
  return failure("EXECUTE_FAILED");
}

/**
 * One incarnation of a caller-owned scripted executor. Only execute dispatches
 * a call. Each operation takes an optional final promise to hold its completion.
 * Reject a gate to inject failure. Reconnect returns a separate borrower, and
 * late settlements reject and are counted on the retired connection.
 */
export function createFixtureStatementLifetime({ executor, capacity = 8 } = {}) {
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 4096) {
    throw new RangeError("Invalid fixture statement capacity");
  }
  if (typeof executor?.execute !== "function") throw new TypeError("Invalid fixture executor");

  const statements = new Map();
  const released = new WeakSet();
  let active = true;
  let preparing = 0;
  let executing = 0;
  let closing = 0;
  let lateCompletions = 0;

  function checkCompletion() {
    if (!active) {
      lateCompletions++;
      throw failure("REPLACED");
    }
  }

  async function prepare(sql, gate) {
    if (!active) throw failure("REPLACED");
    if (typeof sql !== "string" || !sql.length || !validGate(gate)) {
      throw new TypeError("Invalid fixture preparation");
    }
    if (statements.size + preparing >= capacity) throw failure("CAPACITY");

    preparing++;
    const [completion] = await Promise.allSettled([gate]);
    preparing--;
    checkCompletion();
    if (completion.status === "rejected") throw failure("PREPARE_FAILED");

    const handle = Object.freeze(Object.create(null));
    statements.set(handle, { sql, closing: false });
    return handle;
  }

  async function execute(handle, params = [], gate) {
    if (!active) throw failure("REPLACED");
    const statement = statements.get(handle);
    if (!statement) throw failure(released.has(handle) ? "CLOSED" : "INVALID_HANDLE");
    if (statement.closing) throw failure("CLOSING");
    if (statement.execution) throw failure("BUSY");
    if (!validGate(gate)) throw new TypeError("Invalid fixture execution gate");
    const bindings = copyBindings(params);

    executing++;
    const drained = Promise.withResolvers();
    statement.execution = drained.promise;
    try {
      const call = async () => executor.execute(statement.sql, bindings);
      const [result, completion] = await Promise.allSettled([call(), gate]);
      checkCompletion();
      if (result.status === "rejected") throw executionFailure(result.reason);
      if (completion.status === "rejected") throw failure("EXECUTE_FAILED");
      return result.value;
    } finally {
      executing--;
      statement.execution = undefined;
      drained.resolve();
    }
  }

  async function finishClose(handle, statement, gate) {
    closing++;
    const [, completion] = await Promise.allSettled([statement.execution, gate]);
    closing--;
    checkCompletion();
    if (completion.status === "rejected") {
      // Keep the slot fenced. Only a retry of close may release it.
      statement.close = undefined;
      throw failure("CLOSE_FAILED");
    }
    statements.delete(handle);
    released.add(handle);
  }

  function close(handle, gate) {
    if (!active) return Promise.reject(failure("REPLACED"));
    if (released.has(handle)) return Promise.resolve();
    const statement = statements.get(handle);
    if (!statement) return Promise.reject(failure("INVALID_HANDLE"));
    if (statement.close) return statement.close;
    if (!validGate(gate)) return Promise.reject(new TypeError("Invalid fixture close gate"));

    statement.closing = true;
    statement.close = finishClose(handle, statement, gate);
    return statement.close;
  }

  function reconnect(nextExecutor) {
    if (!active) throw failure("REPLACED");
    if (nextExecutor === executor) throw new TypeError("Expected a replacement executor");
    const next = createFixtureStatementLifetime({ executor: nextExecutor, capacity });
    active = false;
    statements.clear();
    return next;
  }

  function snapshot() {
    return Object.freeze({
      active,
      capacity,
      reserved: active ? statements.size + preparing : 0,
      preparing,
      executing,
      closing,
      lateCompletions,
    });
  }

  return Object.freeze({ prepare, execute, close, reconnect, snapshot });
}
