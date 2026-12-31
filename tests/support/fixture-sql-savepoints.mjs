const MAX_SAVEPOINTS = 128;
const MAX_ROWS = 1024;
const MAX_NAME_LENGTH = 128;
const MAX_VALUE_LENGTH = 4096;

function assertBoundedInteger(value, label, maximum) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum)
    throw new TypeError(`Invalid fixture ${label} limit`);
}

function assertName(value, label) {
  if (typeof value !== "string" || value.length < 1 || value.length > MAX_NAME_LENGTH)
    throw new TypeError(`Invalid fixture ${label}`);
}

function asRows(map) {
  return Object.fromEntries(map);
}

export function createFixtureSqlSavepoints({
  maxSavepoints = 16,
  maxRows = 128,
  failCommit = false,
} = {}) {
  assertBoundedInteger(maxSavepoints, "savepoint", MAX_SAVEPOINTS);
  assertBoundedInteger(maxRows, "row", MAX_ROWS);
  if (typeof failCommit !== "boolean") throw new TypeError("Invalid fixture commit setting");

  let committed = new Map();
  let staged = new Map();
  let savepoints = [];
  let active = true;
  let disposed = false;
  const trace = [];

  function assertUsable() {
    if (disposed) throw new Error("Fixture connection is disposed");
  }

  function assertTransaction() {
    assertUsable();
    if (!active) throw new Error("Fixture transaction is not active");
  }

  function findSavepoint(name) {
    const index = savepoints.findIndex((point) => point.name === name);
    if (index < 0) throw new Error("Unknown savepoint");
    return index;
  }

  function snapshot() {
    return Object.freeze({
      committed: Object.freeze(asRows(committed)),
      staged: Object.freeze(asRows(staged)),
      savepoints: Object.freeze(savepoints.map(({ name }) => name)),
      active,
      disposed,
      trace: Object.freeze([...trace]),
    });
  }

  return Object.freeze({
    begin() {
      assertUsable();
      if (active) throw new Error("Fixture transaction is already active");
      staged = new Map();
      savepoints = [];
      active = true;
      trace.push("begin");
    },
    stage(key, value) {
      assertTransaction();
      assertName(key, "row key");
      if (typeof value !== "string" || value.length > MAX_VALUE_LENGTH)
        throw new TypeError("Invalid fixture row value");
      if (!staged.has(key) && staged.size >= maxRows)
        throw new RangeError("Fixture row limit reached");
      staged.set(key, value);
      trace.push(`stage:${key}`);
    },
    savepoint(name) {
      assertTransaction();
      assertName(name, "savepoint name");
      const existing = savepoints.findIndex((point) => point.name === name);
      if (existing >= 0) {
        savepoints = savepoints.slice(0, existing + 1);
        savepoints[existing] = { name, staged: new Map(staged) };
      } else {
        if (savepoints.length >= maxSavepoints)
          throw new RangeError("Fixture savepoint limit reached");
        savepoints.push({ name, staged: new Map(staged) });
      }
      trace.push(`savepoint:${name}`);
    },
    rollbackTo(name) {
      assertTransaction();
      assertName(name, "savepoint name");
      const index = findSavepoint(name);
      staged = new Map(savepoints[index].staged);
      savepoints = savepoints.slice(0, index + 1);
      trace.push(`rollback-to:${name}`);
    },
    release(name) {
      assertTransaction();
      assertName(name, "savepoint name");
      const index = findSavepoint(name);
      savepoints.splice(index, 1);
      trace.push(`release:${name}`);
    },
    commit() {
      assertTransaction();
      if (failCommit) {
        trace.push("commit:failed");
        throw new Error("Synthetic commit failure");
      }
      committed = new Map(committed);
      for (const [key, value] of staged) committed.set(key, value);
      staged = new Map();
      savepoints = [];
      active = false;
      trace.push("commit:ok");
    },
    rollback() {
      assertTransaction();
      staged = new Map();
      savepoints = [];
      active = false;
      trace.push("rollback");
    },
    readCommitted() {
      return asRows(committed);
    },
    readStaged() {
      return asRows(staged);
    },
    savepointNames() {
      return savepoints.map(({ name }) => name);
    },
    callTrace() {
      return [...trace];
    },
    snapshot,
    isDisposed() {
      return disposed;
    },
    dispose() {
      if (disposed) return;
      staged = new Map();
      savepoints = [];
      active = false;
      disposed = true;
      trace.push("dispose");
    },
  });
}
