import { addAbortListener } from "node:events";
import { MAX_TIMER_DELAY_MS, readPlainOptions } from "./clock.mjs";

const OPTION_KEYS = new Set([
  "clock",
  "signal",
  "firstByteMs",
  "idleMs",
  "totalMs",
  "maxBytes",
  "maxEmptyChunks",
]);

function validate(options) {
  const fields = readPlainOptions(options, OPTION_KEYS, "Invalid body deadline options");
  const { clock, signal, firstByteMs, idleMs, totalMs, maxBytes, maxEmptyChunks } = fields;
  if (
    typeof clock?.monotonicMs !== "function" ||
    typeof clock.setTimeout !== "function" ||
    typeof clock.clearTimeout !== "function"
  ) {
    throw new TypeError("A monotonic test clock is required");
  }
  if (!(signal instanceof AbortSignal)) throw new TypeError("An abort signal is required");
  for (const ms of [firstByteMs, idleMs, totalMs]) {
    if (!Number.isSafeInteger(ms) || ms < 1 || ms > MAX_TIMER_DELAY_MS) {
      throw new RangeError("Invalid body deadline");
    }
  }
  for (const limit of [maxBytes, maxEmptyChunks]) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Invalid body limit");
  }
  return fields;
}

/**
 * Drain a scripted Response on its test clock. The transcript counts only admitted
 * bytes and empty chunks, never the body, source errors or cancellation reason.
 * A deadline is exclusive. Total wins a phase tie, and the first callback wins
 * when cancellation and expiry share a clock tick.
 */
export async function readFixtureBody(response, options) {
  const { clock, signal, firstByteMs, idleMs, totalMs, maxBytes, maxEmptyChunks } =
    validate(options);
  if (!(response instanceof Response) || response.bodyUsed || response.body?.locked) {
    throw new TypeError("An unused fixture response is required");
  }

  const start = clock.monotonicMs();
  const elapsed = () => clock.monotonicMs() - start;
  let bytes = 0;
  let emptyChunks = 0;
  function transcript(outcome, deadline = null) {
    return Object.freeze({ outcome, deadline, elapsedMs: elapsed(), bytes, emptyChunks });
  }

  if (signal.aborted) return transcript("cancelled");
  if (response.body === null) return transcript("complete");

  const reader = response.body.getReader();
  let listener;
  let timer;
  let stopped;

  function stop(outcome, deadline) {
    if (stopped) return;
    // Record the winner before cancellation wakes the outstanding read as EOF.
    stopped = transcript(outcome, deadline);
    // A clone's cancellation can wait for the other branch. A later rejection
    // cannot change this outcome or expose the source's reason.
    void reader.cancel().catch(() => undefined);
  }

  function disarm() {
    if (timer) {
      clock.clearTimeout(timer.handle);
      timer = undefined;
    }
  }

  function arm(phase, budgetMs) {
    disarm();
    const now = elapsed();
    const due = Math.min(totalMs, now + budgetMs);
    const deadline = due === totalMs ? "total" : phase;
    const handle = clock.setTimeout(() => {
      if (timer?.handle === handle) stop("timeout", deadline);
    }, due - now);
    timer = { handle, due, deadline };
  }

  try {
    listener = addAbortListener(signal, () => stop("cancelled"));
    arm("first-byte", firstByteMs);
    while (!stopped) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch {
        // Apply the same cutoff to a rejected read as to bytes and EOF.
        chunk = null;
      }
      if (stopped) break;
      if (elapsed() >= timer.due) {
        stop("timeout", timer.deadline);
        break;
      }
      if (chunk === null) return transcript("interrupted");
      if (chunk.done) return transcript("complete");
      if (!(chunk.value instanceof Uint8Array)) {
        stop("interrupted");
        break;
      }

      const size = chunk.value.byteLength;
      if (size === 0) {
        if (emptyChunks === maxEmptyChunks) stop("empty-limit");
        else emptyChunks += 1;
      } else if (size > maxBytes - bytes) {
        stop("byte-limit");
      } else {
        bytes += size;
        arm("idle", idleMs);
      }
    }
    return stopped;
  } finally {
    disarm();
    listener?.[Symbol.dispose]();
    reader.releaseLock();
  }
}
