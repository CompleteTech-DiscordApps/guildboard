const DEFAULT_MAX_BYTES = 65_536;
const DEFAULT_TYPES = Object.freeze([
  "text/plain",
  "image/png",
  "application/x-guildboard-elements",
]);

export const SYNTHETIC_CLIPBOARD_TYPES = DEFAULT_TYPES;

export class ClipboardPortError extends Error {
  constructor(code) {
    super(code);
    this.name = "ClipboardPortError";
    this.code = code;
  }
}

function copyBytes(value, maxBytes) {
  if (!(value instanceof Uint8Array)) {
    throw new TypeError("Clipboard data must be a Uint8Array");
  }
  if (value.byteLength > maxBytes) {
    throw new ClipboardPortError("SIZE_LIMIT");
  }
  return Uint8Array.from(value);
}

function checkType(type, types) {
  if (typeof type !== "string" || !types.has(type)) {
    throw new ClipboardPortError("FORMAT_UNAVAILABLE");
  }
}

export function createClipboardPort(options = undefined) {
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_BYTES;
  const itemTypes = options?.itemTypes ?? DEFAULT_TYPES;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > 1_048_576) {
    throw new RangeError("Invalid clipboard byte limit");
  }
  if (!Array.isArray(itemTypes) || itemTypes.length < 1 || itemTypes.length > 16) {
    throw new TypeError("Invalid clipboard item types");
  }
  const types = new Set(itemTypes);
  if (
    types.size !== itemTypes.length ||
    itemTypes.some((type) => typeof type !== "string" || type.length < 1 || type.length > 96)
  ) {
    throw new TypeError("Invalid clipboard item types");
  }

  let nextClientId = 0;
  let nextOperationId = 0;
  const clients = new Map();
  const operations = new Map();
  const counts = { reads: 0, writes: 0, denied: 0, failed: 0, completed: 0 };

  function requireClient(clientId) {
    const state = clients.get(clientId);
    if (!state || state.disposed) throw new ClipboardPortError("CLIENT_DISPOSED");
    return state;
  }

  function request(clientId, operation, type, bytes = undefined) {
    const state = requireClient(clientId);
    checkType(type, types);
    const id = ++nextOperationId;
    let resolvePromise;
    let rejectPromise;
    const promise = new Promise((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    });
    const entry = { id, clientId, operation, type, bytes, resolvePromise, rejectPromise };
    operations.set(id, entry);
    state.pending.add(id);
    counts[operation === "read" ? "reads" : "writes"] += 1;
    return { id, promise };
  }

  function clearOperation(entry) {
    operations.delete(entry.id);
    clients.get(entry.clientId)?.pending.delete(entry.id);
  }

  function rejectOperation(entry, code) {
    clearOperation(entry);
    if (code === "DENIED") counts.denied += 1;
    else counts.failed += 1;
    entry.rejectPromise(new ClipboardPortError(code));
  }

  function createClient() {
    const clientId = ++nextClientId;
    const state = { disposed: false, pending: new Set(), offered: new Map() };
    clients.set(clientId, state);
    return Object.freeze({
      read(type) {
        return request(clientId, "read", type).promise;
      },
      write(type, data) {
        checkType(type, types);
        const detached = copyBytes(data, maxBytes);
        return request(clientId, "write", type, detached).promise;
      },
      dispose() {
        if (state.disposed) return false;
        state.disposed = true;
        for (const id of [...state.pending]) {
          const entry = operations.get(id);
          if (entry) rejectOperation(entry, "CLIENT_DISPOSED");
        }
        state.offered.clear();
        return true;
      },
    });
  }

  const driver = Object.freeze({
    offer(client, type, data) {
      const clientId = clientIds.get(client);
      const state = requireClient(clientId);
      checkType(type, types);
      state.offered.set(type, copyBytes(data, maxBytes));
    },
    deny(operationId) {
      const entry = operations.get(operationId);
      if (!entry) return false;
      rejectOperation(entry, "DENIED");
      return true;
    },
    fail(operationId) {
      const entry = operations.get(operationId);
      if (!entry) return false;
      rejectOperation(entry, entry.operation === "read" ? "READ_FAILED" : "WRITE_FAILED");
      return true;
    },
    resolve(operationId) {
      const entry = operations.get(operationId);
      if (!entry) return false;
      const state = clients.get(entry.clientId);
      if (!state || state.disposed) {
        clearOperation(entry);
        return false;
      }
      clearOperation(entry);
      counts.completed += 1;
      if (entry.operation === "read") {
        const offered = state.offered.get(entry.type);
        if (!offered) {
          counts.failed += 1;
          entry.rejectPromise(new ClipboardPortError("FORMAT_UNAVAILABLE"));
        } else {
          entry.resolvePromise(Uint8Array.from(offered));
        }
      } else {
        state.offered.set(entry.type, Uint8Array.from(entry.bytes));
        entry.resolvePromise();
      }
      return true;
    },
    pending() {
      return [...operations.values()].map(({ id, clientId, operation, type }) =>
        Object.freeze({ id, clientId, operation, type }),
      );
    },
    metadata() {
      return Object.freeze({
        counts: Object.freeze({ ...counts }),
        itemTypes: Object.freeze([...types]),
        pending: operations.size,
        clients: clients.size,
      });
    },
  });
  const clientIds = new WeakMap();
  const originalCreateClient = createClient;
  return Object.freeze({
    createClient() {
      const client = originalCreateClient();
      clientIds.set(client, nextClientId);
      return client;
    },
    driver,
  });
}
