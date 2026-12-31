function cloneValue(value) {
  if (Buffer.isBuffer(value)) return Buffer.from(value);
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value && typeof value === "object") {
    const clone = Object.create(Object.getPrototypeOf(value));
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor && "value" in descriptor) {
        Object.defineProperty(clone, key, { ...descriptor, value: cloneValue(descriptor.value) });
      } else if (descriptor) {
        Object.defineProperty(clone, key, descriptor);
      }
    }
    return clone;
  }
  return value;
}

function isBytes(value) {
  return Buffer.isBuffer(value) || value instanceof Uint8Array;
}

function equalValue(actual, expected) {
  if (isBytes(actual) && isBytes(expected)) {
    return actual.byteLength === expected.byteLength &&
      Buffer.from(actual.buffer, actual.byteOffset, actual.byteLength).equals(
        Buffer.from(expected.buffer, expected.byteOffset, expected.byteLength),
      );
  }
  if (typeof actual !== typeof expected) return false;
  if (actual === null || expected === null || typeof actual !== "object") {
    return Object.is(actual, expected);
  }
  if (Array.isArray(actual) || Array.isArray(expected)) {
    return Array.isArray(actual) && Array.isArray(expected) && actual.length === expected.length &&
      actual.every((value, index) => equalValue(value, expected[index]));
  }
  const actualKeys = Reflect.ownKeys(actual);
  const expectedKeys = Reflect.ownKeys(expected);
  return actualKeys.length === expectedKeys.length &&
    expectedKeys.every((key) => Object.hasOwn(actual, key) && equalValue(actual[key], expected[key]));
}

function assertPlainStep(step) {
  if (typeof step !== "object" || step === null || Array.isArray(step)) {
    throw new TypeError("Script steps must be objects");
  }
  if (typeof step.sql !== "string") throw new TypeError("Script steps need a SQL string");
  if (Object.hasOwn(step, "params") && !Array.isArray(step.params)) {
    throw new TypeError("Prepared step parameters must be an array");
  }
  if (Object.hasOwn(step, "error") && !(step.error instanceof Error)) {
    throw new TypeError("Script failure must be an Error");
  }
  if (Object.hasOwn(step, "error") === Object.hasOwn(step, "result")) {
    throw new TypeError("Each script step needs exactly one result or failure");
  }
}

export class ScriptedExecutorError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ScriptedExecutorError";
    this.code = code;
  }
}

/**
 * A per-session SqlExecutor double. Prepared and static calls consume independent ordered scripts.
 * Step failures and mismatches are deliberately redacted: SQL and bound values are never included.
 */
export function createScriptedExecutor({ prepared = [], static: staticSteps = [] } = {}) {
  if (!Array.isArray(prepared) || !Array.isArray(staticSteps)) {
    throw new TypeError("Prepared and static scripts must be arrays");
  }
  for (const step of prepared) assertPlainStep(step);
  for (const step of staticSteps) assertPlainStep(step);

  const scripts = {
    prepared: prepared.map(cloneValue),
    static: staticSteps.map(cloneValue),
  };
  const positions = { prepared: 0, static: 0 };
  let closed = false;

  function consume(kind, sql, params = undefined) {
    if (closed) throw new ScriptedExecutorError("CLOSED", "SQL executor is closed");
    const position = positions[kind];
    const step = scripts[kind][position];
    if (!step) {
      throw new ScriptedExecutorError("UNEXPECTED_CALL", `Unexpected ${kind} SQL call`);
    }
    const expectedParams = kind === "prepared" ? (step.params ?? []) : undefined;
    if (
      step.sql !== sql ||
      (kind === "prepared" &&
        (params.length !== expectedParams.length ||
          !params.every((value, index) => equalValue(value, expectedParams[index]))))
    ) {
      throw new ScriptedExecutorError("SCRIPT_MISMATCH", `${kind} SQL call did not match its script`);
    }
    positions[kind] += 1;
    if (step.error) throw cloneValue(step.error);
    return cloneValue(step.result);
  }

  return Object.freeze({
    execute(sql, params = []) {
      return Promise.resolve().then(() => consume("prepared", sql, params));
    },
    executeStatic(sql) {
      return Promise.resolve().then(() => consume("static", sql));
    },
    close() {
      if (closed) return Promise.resolve();
      closed = true;
      const remainingPrepared = scripts.prepared.length - positions.prepared;
      const remainingStatic = scripts.static.length - positions.static;
      if (remainingPrepared !== 0 || remainingStatic !== 0) {
        return Promise.reject(
          new ScriptedExecutorError("SCRIPT_REMAINDER", "SQL executor closed with unconsumed steps"),
        );
      }
      return Promise.resolve();
    },
    remaining() {
      return Object.freeze({
        prepared: scripts.prepared.length - positions.prepared,
        static: scripts.static.length - positions.static,
      });
    },
  });
}
