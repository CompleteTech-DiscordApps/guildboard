/**
 * Test-only observer for the collaboration Store port. The trace records method
 * boundaries and outcomes only; it never retains arguments or thrown values.
 * A successful commit callback means only that the Store's callback returned.
 * The surrounding transaction must settle successfully before it can indicate
 * a committed transaction, and this observer cannot prove database durability.
 */
export function createTransactionRecorder(store, { limit = 256 } = {}) {
  if (!store || typeof store.transact !== "function" || typeof store.releaseResult !== "function")
    throw new TypeError("store");
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("limit");

  let nextId = 1;
  let exhausted = false;
  const events = [];
  const objectIds = new WeakMap();
  const primitiveIds = new Map();

  function emit(transaction, event, outcome) {
    if (events.length >= limit) {
      exhausted = true;
      return;
    }
    events.push({ transaction, event, outcome });
  }

  function outcomeFor(event, value) {
    if (event.startsWith("authorize_")) return value === true ? "allowed" : "denied";
    if (event === "receipt_read") return value === undefined ? "miss" : "hit";
    if (event === "element_read") return value === undefined ? "miss" : "hit";
    if (event === "candidate_validation") return value === true ? "valid" : "invalid";
    return "returned";
  }

  function invoke(transaction, event, operation) {
    emit(transaction, event, "started");
    let value;
    try {
      value = operation();
    } catch (error) {
      emit(transaction, event, "threw");
      throw error;
    }
    if (value && typeof value.then === "function") {
      return Promise.resolve(value).then(
        (result) => {
          emit(transaction, event, outcomeFor(event, result));
          return result;
        },
        (error) => {
          emit(transaction, event, "rejected");
          throw error;
        },
      );
    }
    emit(transaction, event, outcomeFor(event, value));
    return value;
  }

  function rememberResult(result, transaction) {
    if (result !== null && (typeof result === "object" || typeof result === "function")) {
      const ids = objectIds.get(result) ?? [];
      ids.push(transaction);
      objectIds.set(result, ids);
    } else {
      const ids = primitiveIds.get(result) ?? [];
      ids.push(transaction);
      primitiveIds.set(result, ids);
    }
  }

  function takeResultId(result) {
    const ids = result !== null && (typeof result === "object" || typeof result === "function")
      ? objectIds.get(result)
      : primitiveIds.get(result);
    const transaction = ids?.shift();
    if (ids?.length === 0) {
      if (result !== null && (typeof result === "object" || typeof result === "function"))
        objectIds.delete(result);
      else primitiveIds.delete(result);
    }
    return transaction ?? `tx-${nextId++}`;
  }

  const observed = {
    transact(callback) {
      const transaction = `tx-${nextId++}`;
      emit(transaction, "transaction_start", "started");
      let result;
      try {
        result = store.transact((tx) => callback({
          authorizeRead: () => invoke(transaction, "authorize_read", () => tx.authorizeRead()),
          authorizeWrite: () => invoke(transaction, "authorize_write", () => tx.authorizeWrite()),
          receipt: (key) => invoke(transaction, "receipt_read", () => tx.receipt(key)),
          head: () => invoke(transaction, "head_read", () => tx.head()),
          element: (id) => invoke(transaction, "element_read", () => tx.element(id)),
          validateCandidate: (changes) =>
            invoke(transaction, "candidate_validation", () => tx.validateCandidate(changes)),
          commit: (key, digest, revision, changes) =>
            invoke(transaction, "commit_callback", () => tx.commit(key, digest, revision, changes)),
        }));
      } catch (error) {
        emit(transaction, "transaction_settlement", "threw");
        throw error;
      }
      if (result && typeof result.then === "function") {
        return Promise.resolve(result).then(
          (value) => {
            emit(transaction, "transaction_settlement", "fulfilled");
            rememberResult(value, transaction);
            return value;
          },
          (error) => {
            emit(transaction, "transaction_settlement", "rejected");
            throw error;
          },
        );
      }
      emit(transaction, "transaction_settlement", "fulfilled");
      rememberResult(result, transaction);
      return result;
    },
    releaseResult(result) {
      const transaction = takeResultId(result);
      return invoke(transaction, "result_release", () => store.releaseResult(result));
    },
  };

  return {
    store: observed,
    trace() {
      return { events: events.map((event) => ({ ...event })), exhausted };
    },
  };
}
