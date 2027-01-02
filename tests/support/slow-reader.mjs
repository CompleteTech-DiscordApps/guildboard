import { readPlainOptions } from "./clock.mjs";

const OPTION_KEYS = new Set([
  "clock",
  "maxCaptureBytes",
  "maxCreditBytes",
  "maxPendingBytes",
  "drainDelayMs",
  "withheld",
]);

const DEFAULT_MAX_CAPTURE_BYTES = 64 * 1024;
const DEFAULT_MAX_CREDIT_BYTES = 1024 * 1024;
const DEFAULT_MAX_PENDING_BYTES = 1024 * 1024;

function boundedInteger(value, fallback, maximum, message) {
  const result = value === undefined ? fallback : value;
  if (!Number.isSafeInteger(result) || result < 0 || result > maximum) {
    throw new RangeError(message);
  }
  return result;
}

function copyBytes(value) {
  if (!(value instanceof Uint8Array)) {
    throw new TypeError("Slow reader writes must be Uint8Array values");
  }
  return Uint8Array.from(value);
}

/**
 * Make a deterministic, bounded byte sink for collaboration backpressure tests.
 * Credits are bytes, and only bytes consumed by a scheduled drain enter capture.
 */
export function createSlowReader(options = undefined) {
  const fields = readPlainOptions(options, OPTION_KEYS, "Invalid slow reader options");
  const clock = fields.clock;
  if (
    typeof clock !== "object" ||
    clock === null ||
    typeof clock.setTimeout !== "function" ||
    typeof clock.clearTimeout !== "function"
  ) {
    throw new TypeError("Slow reader requires a deterministic test clock");
  }

  const maxCaptureBytes = boundedInteger(
    fields.maxCaptureBytes,
    DEFAULT_MAX_CAPTURE_BYTES,
    DEFAULT_MAX_PENDING_BYTES,
    "Invalid slow reader capture bound",
  );
  const maxCreditBytes = boundedInteger(
    fields.maxCreditBytes,
    DEFAULT_MAX_CREDIT_BYTES,
    Number.MAX_SAFE_INTEGER,
    "Invalid slow reader credit bound",
  );
  const maxPendingBytes = boundedInteger(
    fields.maxPendingBytes,
    DEFAULT_MAX_PENDING_BYTES,
    Number.MAX_SAFE_INTEGER,
    "Invalid slow reader pending bound",
  );
  const drainDelayMs = boundedInteger(
    fields.drainDelayMs,
    1,
    2_147_483_647,
    "Invalid slow reader drain delay",
  );
  let withheld = fields.withheld === undefined ? false : fields.withheld;
  if (typeof withheld !== "boolean") {
    throw new TypeError("Invalid slow reader options");
  }

  const capture = new Uint8Array(maxCaptureBytes);
  const queue = [];
  let captureLength = 0;
  let omittedCaptureBytes = 0;
  let pendingLength = 0;
  let credit = 0;
  let closed = false;
  let drainHandle;
  let closeReason;

  function captureConsumed(bytes, start, length) {
    const room = maxCaptureBytes - captureLength;
    const copied = Math.min(room, length);
    if (copied > 0) {
      capture.set(bytes.subarray(start, start + copied), captureLength);
      captureLength += copied;
    }
    omittedCaptureBytes += length - copied;
  }

  function settleCompletedWrites() {
    while (queue.length > 0 && queue[0].offset === queue[0].bytes.length) {
      queue.shift().resolve();
    }
  }

  function scheduleDrain() {
    if (closed || withheld || drainHandle !== undefined || credit === 0 || pendingLength === 0) {
      return;
    }
    drainHandle = clock.setTimeout(() => {
      drainHandle = undefined;
      if (closed || withheld) return;

      let remainingCredit = credit;
      credit = 0;
      while (remainingCredit > 0 && queue.length > 0) {
        const item = queue[0];
        const consumed = Math.min(remainingCredit, item.bytes.length - item.offset);
        captureConsumed(item.bytes, item.offset, consumed);
        item.offset += consumed;
        pendingLength -= consumed;
        remainingCredit -= consumed;
        settleCompletedWrites();
      }
      credit = remainingCredit;
      scheduleDrain();
    }, drainDelayMs);
  }

  return Object.freeze({
    write(value) {
      if (closed) return Promise.reject(closeReason ?? new Error("Slow reader is closed"));
      const bytes = copyBytes(value);
      if (bytes.length === 0) return Promise.resolve();
      if (bytes.length > maxPendingBytes - pendingLength) {
        return Promise.reject(new RangeError("Slow reader pending capacity exceeded"));
      }
      pendingLength += bytes.length;
      const promise = new Promise((resolve, reject) => {
        queue.push({ bytes, offset: 0, resolve, reject });
      });
      scheduleDrain();
      return promise;
    },
    grantCredit(byteCount) {
      if (closed) throw new Error("Slow reader is closed");
      if (!Number.isSafeInteger(byteCount) || byteCount < 0) {
        throw new RangeError("Invalid slow reader byte credit");
      }
      if (byteCount > maxCreditBytes - credit) {
        throw new RangeError("Slow reader credit capacity exceeded");
      }
      credit += byteCount;
      scheduleDrain();
      return credit;
    },
    withholdDrains(nextWithheld = true) {
      if (closed) throw new Error("Slow reader is closed");
      if (typeof nextWithheld !== "boolean") {
        throw new TypeError("Drain withholding must be a boolean");
      }
      withheld = nextWithheld;
      if (withheld && drainHandle !== undefined) {
        clock.clearTimeout(drainHandle);
        drainHandle = undefined;
      } else if (!withheld) {
        scheduleDrain();
      }
    },
    pendingBytes() {
      return pendingLength;
    },
    availableCreditBytes() {
      return credit;
    },
    capturedBytes() {
      return capture.slice(0, captureLength);
    },
    capturedByteCount() {
      return captureLength;
    },
    omittedCaptureBytes() {
      return omittedCaptureBytes;
    },
    isClosed() {
      return closed;
    },
    close(reason = new Error("Slow reader closed")) {
      if (closed) return 0;
      if (!(reason instanceof Error)) {
        throw new TypeError("Slow reader close reason must be an Error");
      }
      closed = true;
      closeReason = reason;
      if (drainHandle !== undefined) {
        clock.clearTimeout(drainHandle);
        drainHandle = undefined;
      }
      const abandoned = pendingLength;
      pendingLength = 0;
      credit = 0;
      for (const item of queue.splice(0)) item.reject(reason);
      return abandoned;
    },
  });
}
