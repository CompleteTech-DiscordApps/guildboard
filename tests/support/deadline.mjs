/** A fixture operation exceeded its shared monotonic deadline. */
export class FixtureDeadlineError extends Error {
  constructor() {
    super("Fixture operation deadline exceeded");
    this.name = "FixtureDeadlineError";
    this.code = "FIXTURE_DEADLINE_EXCEEDED";
  }
}

/** The caller canceled a fixture operation. */
export class FixtureCancelledError extends Error {
  constructor(reason) {
    super("Fixture operation cancelled", { cause: reason });
    this.name = "FixtureCancelledError";
    this.code = "FIXTURE_CANCELLED";
  }
}

/**
 * Creates waits that all use one absolute monotonic deadline. Each wait owns
 * its timer and cancellation listener; a retry must reuse this object.
 * Aborting the signal asks the adapter to stop. It cannot prove the worker did.
 */
export function createFixtureDeadline({ clock, deadlineMs, signal = undefined }) {
  if (
    !clock ||
    typeof clock.monotonicMs !== "function" ||
    typeof clock.setTimeout !== "function" ||
    typeof clock.clearTimeout !== "function"
  ) {
    throw new TypeError("A monotonic test clock is required");
  }
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs < 0) {
    throw new RangeError("Invalid absolute monotonic deadline");
  }
  if (signal !== undefined && !(signal instanceof AbortSignal)) {
    throw new TypeError("signal must be an AbortSignal");
  }

  function wait(operation) {
    if (typeof operation !== "function") {
      return Promise.reject(new TypeError("operation must be a function"));
    }

    return new Promise((resolve, reject) => {
      const controller = new AbortController();
      let timer;
      let settled = false;

      const cleanup = () => {
        if (timer !== undefined) {
          clock.clearTimeout(timer);
          timer = undefined;
        }
        signal?.removeEventListener("abort", onCallerAbort);
      };

      const settle = (complete, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        complete(value);
      };

      const cancel = (error) => {
        controller.abort(error);
        settle(reject, error);
      };

      const onCallerAbort = () => cancel(new FixtureCancelledError(signal.reason));

      if (signal?.aborted) {
        onCallerAbort();
        return;
      }

      const remaining = deadlineMs - clock.monotonicMs();
      if (remaining <= 0) {
        cancel(new FixtureDeadlineError());
        return;
      }

      try {
        timer = clock.setTimeout(() => cancel(new FixtureDeadlineError()), remaining);
        signal?.addEventListener("abort", onCallerAbort, { once: true });
        // Abort can happen as a side effect of installing a listener/timer in
        // injected fixtures, so do not start work after setup observed it.
        if (signal?.aborted) {
          onCallerAbort();
          return;
        }

        let result;
        try {
          result = operation(controller.signal);
        } catch (error) {
          settle(reject, error);
          return;
        }
        // Attach both handlers immediately. A result arriving after timeout or
        // cancellation is consumed and cannot replace the settled outcome.
        Promise.resolve(result).then(
          (value) => settle(resolve, value),
          (error) => settle(reject, error),
        );
      } catch (error) {
        settle(reject, error);
      }
    });
  }

  return Object.freeze({ wait, deadlineMs });
}
