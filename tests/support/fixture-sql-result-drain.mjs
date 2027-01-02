const MAX_RESULT_SETS = 32;
const MAX_ROWS_PER_SET = 256;
const MAX_CELLS_PER_ROW = 64;

function copyResultValue(value, copies) {
  if (typeof value === "function") throw new TypeError("Unsupported fixture result cell");
  if (value === null || typeof value !== "object") return value;
  if (copies.has(value)) return copies.get(value);

  const prototype = Object.getPrototypeOf(value);
  if (
    ArrayBuffer.isView(value) &&
    (prototype === Buffer.prototype || prototype === Uint8Array.prototype)
  ) {
    // Give even a small pooled Buffer its own backing storage.
    const bytes = new Uint8Array(value);
    const copy = Buffer.isBuffer(value) ? Buffer.from(bytes.buffer) : bytes;
    copies.set(value, copy);
    return copy;
  }

  const isArray = Array.isArray(value);
  const isPlain = isArray
    ? prototype === Array.prototype
    : prototype === Object.prototype || prototype === null;
  if (!isPlain) throw new TypeError("Unsupported fixture result cell");

  // Register before descending so shared references and cycles stay local to this connection.
  const copy = isArray ? [] : Object.create(prototype);
  copies.set(value, copy);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!Object.hasOwn(descriptor, "value")) throw new TypeError("Unsupported fixture result cell");
    descriptor.value = copyResultValue(descriptor.value, copies);
    Object.defineProperty(copy, key, descriptor);
  }
  return copy;
}

function validateResultSets(resultSets) {
  if (
    !Array.isArray(resultSets) ||
    resultSets.length === 0 ||
    resultSets.length > MAX_RESULT_SETS
  ) {
    throw new TypeError("Fixture needs 1 to 32 result sets");
  }
  const copies = new WeakMap();
  // Validate every index, since a skipped row would look like end of results.
  return Array.from({ length: resultSets.length }, (_, setIndex) => {
    const rows = resultSets[setIndex];
    if (!Array.isArray(rows) || rows.length > MAX_ROWS_PER_SET) {
      throw new TypeError("Invalid fixture result set");
    }
    return Object.freeze(
      Array.from({ length: rows.length }, (_, rowIndex) => {
        const row = rows[rowIndex];
        if (!Array.isArray(row) || row.length > MAX_CELLS_PER_ROW) {
          throw new TypeError("Invalid fixture result row");
        }
        return Object.freeze(copyResultValue(row, copies));
      }),
    );
  });
}

function validateFailureIndex(failAdvanceAt, resultSetCount) {
  if (failAdvanceAt === undefined) return;
  if (
    !Number.isSafeInteger(failAdvanceAt) ||
    failAdvanceAt < 1 ||
    failAdvanceAt >= resultSetCount
  ) {
    throw new RangeError("failAdvanceAt must identify an existing result transition");
  }
}

/** Create an isolated, ordered multi-result connection for offline consumer tests. */
export function createFixtureSqlResultDrain({ resultSets, failAdvanceAt } = {}) {
  const sets = validateResultSets(resultSets);
  validateFailureIndex(failAdvanceAt, sets.length);
  let resultIndex = 0;
  let rowIndex = 0;
  let terminalError = false;
  let discarded = false;
  let returned = false;
  let complete = false;
  let advanceAttempts = 0;

  function assertOpen() {
    if (discarded) throw new Error("Fixture connection was discarded");
    if (terminalError) throw new Error("Fixture result advance failed");
  }

  function unreadResults() {
    return !terminalError && !discarded && !complete;
  }

  return Object.freeze({
    readRow() {
      assertOpen();
      const rows = sets[resultIndex];
      if (rowIndex >= rows.length) return undefined;
      return rows[rowIndex++];
    },
    nextResult() {
      assertOpen();
      if (rowIndex < sets[resultIndex].length) {
        throw new Error("Current result set is not exhausted");
      }
      if (resultIndex === sets.length - 1) {
        complete = true;
        return false;
      }
      advanceAttempts += 1;
      if (advanceAttempts === failAdvanceAt) {
        terminalError = true;
        throw new Error("Scripted result advance failure");
      }
      resultIndex += 1;
      rowIndex = 0;
      return true;
    },
    returnForReuse() {
      assertOpen();
      returned = true;
      return Object.freeze({ reusable: !unreadResults(), hasUnreadResults: unreadResults() });
    },
    discard() {
      if (discarded) return false;
      discarded = true;
      returned = false;
      return true;
    },
    observe() {
      return Object.freeze({
        resultIndex,
        rowIndex,
        resultSetCount: sets.length,
        currentSetExhausted:
          complete || (!terminalError && !discarded && rowIndex >= sets[resultIndex].length),
        hasUnreadResults: unreadResults(),
        returned,
        discarded,
        failed: terminalError,
      });
    },
  });
}
