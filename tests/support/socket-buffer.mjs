/**
 * A deterministic, bounded sink for tests of socket write backpressure.
 * It copies each admitted view and exposes partial delivery explicitly; it
 * does not frame, retry, or model a network transport.
 */
export function createSocketBuffer({ maxPendingBytes } = {}) {
  if (!Number.isSafeInteger(maxPendingBytes) || maxPendingBytes < 1) {
    throw new TypeError("maxPendingBytes must be a positive safe integer");
  }

  let pendingBytes = 0;
  let nextId = 1;
  let terminal = undefined;
  const writes = [];
  const history = [];

  const record = (event) => {
    history.push(Object.freeze({ ...event }));
  };

  const settle = (write, outcome, error = undefined) => {
    const event = {
      type: "completion",
      id: write.id,
      outcome,
      bytesWritten: write.offset,
      byteLength: write.bytes.byteLength,
    };
    if (error !== undefined) event.error = error;
    record(event);
    write.onComplete?.(Object.freeze({ ...event }));
  };

  const terminate = (kind, error = undefined) => {
    if (terminal !== undefined) return false;
    terminal = { kind, error };
    record(kind === "closed" ? { type: "close" } : { type: "failure", error });
    const unsettled = writes.splice(0);
    pendingBytes = 0;
    for (const write of unsettled) settle(write, kind, error);
    return true;
  };

  return Object.freeze({
    enqueue(view, onComplete = undefined) {
      if (!ArrayBuffer.isView(view)) throw new TypeError("view must be an ArrayBuffer view");
      if (onComplete !== undefined && typeof onComplete !== "function") {
        throw new TypeError("onComplete must be a function");
      }
      const byteLength = view.byteLength;
      if (byteLength === 0) throw new RangeError("view must contain at least one byte");
      if (terminal !== undefined) return Object.freeze({ accepted: false, reason: terminal.kind });
      if (byteLength > maxPendingBytes - pendingBytes) {
        record({ type: "refused", reason: "capacity", byteLength });
        return Object.freeze({ accepted: false, reason: "capacity" });
      }

      const bytes = new Uint8Array(view.buffer, view.byteOffset, byteLength).slice();
      const id = nextId++;
      writes.push({ id, bytes, offset: 0, onComplete });
      pendingBytes += byteLength;
      record({ type: "enqueue", id, byteLength, pendingBytes });
      return Object.freeze({ accepted: true, id });
    },

    drain(byteCount) {
      if (!Number.isSafeInteger(byteCount) || byteCount < 0) {
        throw new TypeError("byteCount must be a non-negative safe integer");
      }
      if (byteCount > pendingBytes) throw new RangeError("cannot drain more bytes than are pending");
      if (terminal !== undefined && byteCount !== 0) {
        throw new Error("cannot drain a terminal socket buffer");
      }

      let remaining = byteCount;
      while (remaining > 0) {
        const write = writes[0];
        const progress = Math.min(remaining, write.bytes.byteLength - write.offset);
        write.offset += progress;
        pendingBytes -= progress;
        remaining -= progress;
        if (write.offset === write.bytes.byteLength) {
          writes.shift();
          settle(write, "delivered");
        } else {
          record({
            type: "partial",
            id: write.id,
            bytesWritten: write.offset,
            byteLength: write.bytes.byteLength,
            pendingBytes,
          });
        }
      }
      return Object.freeze({ drainedBytes: byteCount, pendingBytes });
    },

    close() {
      return terminate("closed");
    },

    fail(error) {
      if (!(error instanceof Error)) throw new TypeError("error must be an Error");
      return terminate("transport-failure", error);
    },

    get pendingBytes() {
      return pendingBytes;
    },

    get pendingWriteCount() {
      return writes.length;
    },

    get events() {
      return Object.freeze(history.slice());
    },
  });
}
