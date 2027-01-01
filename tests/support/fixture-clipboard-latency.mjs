import { isUint8Array } from "node:util/types";
import { ClipboardPortError, createClipboardPort } from "./clipboard-port.mjs";

// Pass the port a plain view over the exact byte range. Its bounded copy
// can then use Uint8Array.from without invoking a caller's custom iterator.
function byteView(data) {
  if (!isUint8Array(data)) throw new TypeError("Clipboard data must be a Uint8Array");
  // Validate before reading the range. An out-of-bounds view reports zero offset and length.
  Uint8Array.prototype.values.call(data);
  const field = (key) => Reflect.get(Uint8Array.prototype, key, data);
  return new Uint8Array(field("buffer"), field("byteOffset"), field("byteLength"));
}

/**
 * Give each board a client and keep the driver in the test. Only the consumer
 * knows whether a result still belongs to its current board or selection.
 */
export function createClipboardLatency({ maxPending = 16, maxBytes, itemTypes } = {}) {
  if (!Number.isSafeInteger(maxPending) || maxPending < 1 || maxPending > 64) {
    throw new RangeError("Invalid clipboard pending limit");
  }

  // Validate and snapshot the options once. A private port per client lets a
  // disposed board's state go away without retaining a history of clients.
  const formats = createClipboardPort({ maxBytes, itemTypes }).driver.metadata().itemTypes;
  const pending = new Map();
  let nextClientId = 0;

  function createClient() {
    const port = createClipboardPort({ maxBytes, itemTypes: formats });
    const client = port.createClient();
    const clientId = ++nextClientId;
    let disposed = false;

    function request(operation, type, data) {
      if (disposed) throw new ClipboardPortError("CLIENT_DISPOSED");
      if (pending.size >= maxPending) throw new ClipboardPortError("PENDING_LIMIT");

      // The port validates and copies synchronously, then appends the request
      // before returning its promise. Its numeric IDs are local to this port.
      const result = operation === "read" ? client.read(type) : client.write(type, byteView(data));
      const { id } = port.driver.pending().at(-1);
      const handle = Symbol();
      const info = Object.freeze({ handle, clientId, operation, type });
      const entry = { info, id, client, driver: port.driver, abandoned: false };
      pending.set(handle, entry);
      return result.catch((error) => {
        if (entry.abandoned) throw new ClipboardPortError("ABANDONED");
        throw error;
      });
    }

    return Object.freeze({
      clientId,
      read(type) {
        return request("read", type);
      },
      write(type, data) {
        return request("write", type, data);
      },
      dispose() {
        if (disposed) return false;
        disposed = true;
        for (const [handle, entry] of pending) {
          if (entry.client === client) pending.delete(handle);
        }
        return client.dispose();
      },
    });
  }

  const driver = Object.freeze({
    pending() {
      return Object.freeze(Array.from(pending.values(), (entry) => entry.info));
    },
    resolve(handle, bytes) {
      const entry = pending.get(handle);
      if (!entry) return false;
      if (bytes !== undefined) {
        if (entry.info.operation !== "read") throw new TypeError("Only reads accept bytes");
        entry.driver.offer(entry.client, entry.info.type, byteView(bytes));
      }
      pending.delete(handle);
      return entry.driver.resolve(entry.id);
    },
    reject(handle, reason = "DENIED") {
      const entry = pending.get(handle);
      if (!entry) return false;
      if (reason !== "DENIED" && reason !== "FAILED") {
        throw new TypeError("Invalid clipboard rejection");
      }
      pending.delete(handle);
      return reason === "DENIED" ? entry.driver.deny(entry.id) : entry.driver.fail(entry.id);
    },
    abandon(handle) {
      const entry = pending.get(handle);
      if (!entry) return false;
      pending.delete(handle);
      entry.abandoned = true;
      return entry.driver.fail(entry.id);
    },
  });

  return Object.freeze({ createClient, driver });
}
