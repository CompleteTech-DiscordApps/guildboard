const DEFAULT_MAX_BYTES = 1_048_576;

function classifyEnd(bytes, declaredLength) {
  if (declaredLength === undefined) return "missing-length";
  if (bytes < declaredLength) return "short";
  if (bytes > declaredLength) return "overrun";
  return "matched";
}

/**
 * Consume a scripted Response without retaining its body and report byte counts
 * only. `declaredLength` is synthetic fixture metadata, not an HTTP header.
 */
export async function observeFixtureResponseLength(
  response,
  { declaredLength = undefined, maxBytes = DEFAULT_MAX_BYTES, signal = undefined } = {},
) {
  if (typeof response !== "object" || response === null || !("body" in response)) {
    throw new TypeError("A response-like fixture is required");
  }
  if (
    declaredLength !== undefined &&
    (!Number.isSafeInteger(declaredLength) || declaredLength < 0)
  ) {
    throw new TypeError("declaredLength must be a non-negative safe integer");
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new TypeError("maxBytes must be a non-negative safe integer");
  }
  if (
    signal !== undefined &&
    (typeof signal !== "object" || signal === null || typeof signal.addEventListener !== "function")
  ) {
    throw new TypeError("signal must be an AbortSignal");
  }

  let bytes = 0;
  const body = response.body;
  if (body === null) {
    return Object.freeze({ bytes, outcome: classifyEnd(bytes, declaredLength) });
  }

  const reader = body.getReader();
  let cancelled = signal?.aborted === true;
  let outcome;
  const onAbort = () => {
    cancelled = true;
    reader.cancel().catch(() => {});
  };
  if (signal && !cancelled) signal.addEventListener("abort", onAbort, { once: true });

  try {
    if (cancelled) {
      outcome = "cancelled";
    } else {
      while (true) {
        const item = await reader.read();
        if (cancelled || signal?.aborted === true) {
          outcome = "cancelled";
          break;
        }
        if (item.done) {
          outcome = classifyEnd(bytes, declaredLength);
          break;
        }
        if (!ArrayBuffer.isView(item.value)) {
          outcome = "interrupted";
          break;
        }
        bytes += item.value.byteLength;
        if (bytes > maxBytes) {
          outcome = "over-budget";
          break;
        }
      }
    }
  } catch {
    outcome = cancelled || signal?.aborted === true ? "cancelled" : "interrupted";
  } finally {
    if (signal) signal.removeEventListener("abort", onAbort);
    try {
      await reader.cancel();
    } catch {
      // A failed stream may reject cancellation; the lock still must be released.
    }
    reader.releaseLock();
  }

  return Object.freeze({ bytes, outcome });
}
