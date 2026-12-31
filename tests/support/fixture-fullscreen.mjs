const DEFAULT_MAX_PENDING_OPERATIONS = 32;

function operationError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function createFullscreenDocument({
  currentElement = null,
  maxPendingOperations = DEFAULT_MAX_PENDING_OPERATIONS,
} = {}) {
  if (!Number.isSafeInteger(maxPendingOperations) || maxPendingOperations < 1) {
    throw new TypeError("maxPendingOperations must be a positive safe integer");
  }

  let current = currentElement;
  let disposed = false;
  let nextId = 1;
  const operations = new Map();
  const listeners = new Set();

  function assertActive() {
    if (disposed) throw operationError("DISPOSED", "Fullscreen document is disposed");
  }

  function forgetIfComplete(operation) {
    if (operation.changeObserved && operation.promiseSettled) {
      operations.delete(operation.id);
    }
  }

  function rejectOperation(operation, error) {
    if (operation.promiseSettled) {
      operations.delete(operation.id);
      return false;
    }
    operation.promiseSettled = true;
    operation.reject(error);
    operations.delete(operation.id);
    return true;
  }

  function cancelPendingEntries() {
    for (const operation of operations.values()) {
      if (operation.type === "enter") {
        rejectOperation(
          operation,
          operationError("CANCELLED", "Fullscreen entry was cancelled"),
        );
      }
    }
  }

  function request(type, element = null) {
    assertActive();
    if (type === "enter" && (element === null || (typeof element !== "object" && typeof element !== "function"))) {
      throw new TypeError("Fullscreen target must be an element-like object");
    }
    if (type === "enter") cancelPendingEntries();
    if (operations.size >= maxPendingOperations) {
      throw operationError("CAPACITY", "Too many pending fullscreen operations");
    }

    let resolve;
    let reject;
    const promise = new Promise((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    const id = nextId++;
    operations.set(id, {
      id,
      type,
      element,
      resolve,
      reject,
      changeObserved: false,
      promiseSettled: false,
    });
    return { id, promise };
  }

  return {
    get currentElement() {
      return current;
    },

    get pendingOperations() {
      return [...operations.values()].map(({ id, type }) => ({ id, type }));
    },

    get listenerCount() {
      return listeners.size;
    },

    onChange(listener) {
      assertActive();
      if (typeof listener !== "function") throw new TypeError("listener must be a function");
      listeners.add(listener);
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        listeners.delete(listener);
      };
    },

    requestEntry(element) {
      return request("enter", element);
    },

    requestExit() {
      assertActive();
      cancelPendingEntries();
      return request("exit");
    },

    externalExit() {
      assertActive();
      if (operations.size >= maxPendingOperations) {
        throw operationError("CAPACITY", "Too many pending fullscreen operations");
      }
      const id = nextId++;
      operations.set(id, {
        id,
        type: "external-exit",
        element: null,
        changeObserved: false,
        promiseSettled: true,
      });
      return id;
    },

    step(id, action) {
      const operation = operations.get(id);
      if (disposed || !operation) return false;

      if (action === "change") {
        if (operation.changeObserved || operation.promiseRejected) return false;
        operation.changeObserved = true;
        current = operation.type === "enter" ? operation.element : null;
        for (const listener of [...listeners]) listener(current);
        forgetIfComplete(operation);
        return true;
      }

      if (action === "resolve") {
        if (operation.type === "external-exit" || operation.promiseSettled) return false;
        operation.promiseSettled = true;
        operation.resolve();
        forgetIfComplete(operation);
        return true;
      }

      if (action === "reject") {
        if (operation.type === "external-exit" || operation.promiseSettled || operation.changeObserved) {
          return false;
        }
        operation.promiseRejected = true;
        return rejectOperation(
          operation,
          operationError("REJECTED", "Fullscreen request was rejected"),
        );
      }

      throw new TypeError("step action must be change, resolve, or reject");
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const operation of operations.values()) {
        if (operation.type !== "external-exit") {
          rejectOperation(operation, operationError("DISPOSED", "Fullscreen document is disposed"));
        }
      }
      operations.clear();
      listeners.clear();
    },
  };
}
