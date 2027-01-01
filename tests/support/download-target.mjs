/**
 * Create a deterministic, in-memory download destination for export journey tests.
 * No filesystem, browser, or object URL APIs are used.
 */
export function createDownloadTarget({ maxBytes }) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new TypeError("maxBytes must be a non-negative safe integer");
  }

  let current;
  let completed;
  let nextAttemptId = 0;

  const target = {
    get completed() {
      return completed;
    },

    beginAttempt({ name, failClose = false } = {}) {
      if (typeof name !== "string") throw new TypeError("name must be a string");
      if (typeof failClose !== "boolean") throw new TypeError("failClose must be a boolean");

      current?.abort("replaced");
      const attemptId = ++nextAttemptId;
      const chunks = [];
      const pending = [];
      let reservedBytes = 0;
      let state = "open";
      let closePromise;
      let closedResult;
      let resolveClose;
      let rejectClose;

      const isCurrent = () => current === handle;
      const release = () => {
        handle.released = true;
        if (isCurrent()) current = undefined;
      };
      const settleClose = () => {
        if (state !== "closing" || pending.length !== 0) return;
        if (!isCurrent()) {
          state = "aborted";
          release();
          rejectClose?.(new Error("Download attempt was replaced"));
          return;
        }
        if (failClose) {
          state = "failed";
          release();
          rejectClose?.(new Error("Synthetic close failure"));
          return;
        }

        state = "closed";
        const bytes = Buffer.concat(chunks, reservedBytes);
        completed = Object.freeze({ attemptId, name, bytes });
        closedResult = completed;
        release();
        resolveClose?.(completed);
      };

      const handle = {
        attemptId,
        name,
        released: false,

        write(input) {
          if (state !== "open" || !isCurrent()) {
            return Promise.reject(new Error("Download destination is not writable"));
          }
          if (!(input instanceof Uint8Array)) {
            return Promise.reject(new TypeError("write expects a Uint8Array"));
          }
          if (input.byteLength > maxBytes - reservedBytes) {
            return Promise.reject(new RangeError("Download exceeds maxBytes"));
          }

          // Snapshot caller-owned memory before the write can be completed.
          const bytes = Buffer.from(input);
          reservedBytes += bytes.length;
          return new Promise((resolve, reject) => {
            pending.push({ bytes, resolve, reject });
          });
        },

        completeNextWrite() {
          const write = pending.shift();
          if (!write) return false;
          if (state !== "open" && state !== "closing") {
            write.reject(new Error("Download write was cancelled"));
            return false;
          }
          if (!isCurrent()) {
            write.reject(new Error("Download attempt was replaced"));
            settleClose();
            return false;
          }
          chunks.push(write.bytes);
          write.resolve();
          settleClose();
          return true;
        },

        close() {
          if (state === "closed") return Promise.resolve(closedResult);
          if (state === "closing") return closePromise;
          if (state !== "open" || !isCurrent()) {
            return Promise.reject(new Error("Download destination cannot close"));
          }
          state = "closing";
          closePromise = new Promise((resolve, reject) => {
            resolveClose = resolve;
            rejectClose = reject;
          });
          settleClose();
          return closePromise;
        },

        abort(reason = "aborted") {
          if (state === "closed" || state === "aborted" || state === "failed") return false;
          state = "aborted";
          for (const write of pending.splice(0)) {
            write.reject(new Error(`Download attempt ${reason}`));
          }
          release();
          rejectClose?.(new Error(`Download attempt ${reason}`));
          return true;
        },
      };

      current = handle;
      return handle;
    },
  };

  return target;
}
