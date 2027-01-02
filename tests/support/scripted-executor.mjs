const MAX_VALUE_DEPTH = 64;

function snapshotValue(value, ancestors = new WeakSet(), depth = 0) {
  if (depth > MAX_VALUE_DEPTH) {
    throw new ScriptedExecutorError("VALUE_TOO_DEEP", "SQL values exceed the supported nesting depth");
  }
  if (value === null || ["undefined", "boolean", "number", "bigint", "string"].includes(typeof value)) {
    return value;
  }
  if (Buffer.isBuffer(value)) return Buffer.from(value);
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (typeof value !== "object") {
    throw new ScriptedExecutorError("UNSUPPORTED_VALUE", "SQL values contain an unsupported type");
  }
  if (ancestors.has(value)) {
    throw new ScriptedExecutorError("CYCLIC_VALUE", "SQL values must not contain cycles");
  }

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const keys = Reflect.ownKeys(value);
      for (let index = 0; index < value.length; index += 1) {
        if (!Object.hasOwn(value, index)) {
          throw new ScriptedExecutorError("SPARSE_VALUE", "SQL values must not contain sparse arrays");
        }
      }
      if (keys.length !== value.length + 1 || keys.some((key) =>
        key !== "length" && (typeof key !== "string" || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)
      )) {
        throw new ScriptedExecutorError("UNSUPPORTED_VALUE", "SQL arrays may contain only indexed values");
      }
      const clone = new Array(value.length);
      for (let index = 0; index < value.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
          throw new ScriptedExecutorError("UNSUPPORTED_VALUE", "SQL arrays must contain data values");
        }
        clone[index] = snapshotValue(descriptor.value, ancestors, depth + 1);
      }
      return clone;
    }

    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new ScriptedExecutorError("UNSUPPORTED_VALUE", "SQL records must be plain objects");
    }
    const clone = Object.create(prototype);
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (typeof key !== "string" || !descriptor?.enumerable || !("value" in descriptor)) {
        throw new ScriptedExecutorError("UNSUPPORTED_VALUE", "SQL records must contain enumerable string data properties");
      }
      Object.defineProperty(clone, key, {
        value: snapshotValue(descriptor.value, ancestors, depth + 1),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return clone;
  } finally {
    ancestors.delete(value);
  }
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

  const snapshotStep = (step) => {
    const clone = { sql: step.sql };
    if (Object.hasOwn(step, "params")) clone.params = snapshotValue(step.params);
    if (Object.hasOwn(step, "result")) clone.result = snapshotValue(step.result);
    if (Object.hasOwn(step, "error")) {
      clone.error = new Error(step.error.message);
      clone.error.name = step.error.name;
      if (Object.hasOwn(step.error, "code")) clone.error.code = snapshotValue(step.error.code);
    }
    return clone;
  };

  const scripts = {
    prepared: prepared.map(snapshotStep),
    static: staticSteps.map(snapshotStep),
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
    if (step.sql !== sql) {
      throw new ScriptedExecutorError("SCRIPT_MISMATCH", `${kind} SQL call did not match its script`);
    }
    if (kind === "prepared") {
      const actualParams = snapshotValue(params);
      const expectedParams = step.params ?? [];
      if (!Array.isArray(actualParams) || actualParams.length !== expectedParams.length ||
        !actualParams.every((value, index) => equalValue(value, expectedParams[index]))) {
        throw new ScriptedExecutorError("SCRIPT_MISMATCH", `${kind} SQL call did not match its script`);
      }
    }
    positions[kind] += 1;
    if (step.error) {
      const error = new Error(step.error.message);
      error.name = step.error.name;
      if (Object.hasOwn(step.error, "code")) error.code = snapshotValue(step.error.code);
      throw error;
    }
    return snapshotValue(step.result);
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
