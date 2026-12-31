import { readPlainOptions } from "./clock.mjs";

const POLL_OPTION_KEYS = new Set(["deadlineMs", "maxElapsedMs", "maxSteps"]);

/**
 * Poll a fixture clock without draining unrelated timers.
 *
 * The predicate is awaited and may depend on timer callbacks and their promise
 * continuations. Virtual time and timer steps are bounded, but a predicate
 * awaiting real I/O can remain pending because the fixture clock cannot advance
 * or cancel real operations.
 *
 * @param {import("./clock.mjs").TestClock} clock
 * @param {() => unknown | Promise<unknown>} predicate
 * @param {{ deadlineMs: number, maxElapsedMs: number, maxSteps: number }} options
 * @returns {Promise<
 *   | { status: "satisfied", value: unknown, steps: number, elapsedMs: number }
 *   | { status: "step_budget", steps: number, elapsedMs: number }
 *   | { status: "deadline", steps: number, elapsedMs: number }
 * >}
 */
export async function pollTestClock(clock, predicate, options) {
  if (
    typeof clock !== "object" ||
    clock === null ||
    typeof clock.nowMs !== "function" ||
    typeof clock.nextDueMs !== "function" ||
    typeof clock.runNextAsync !== "function" ||
    typeof clock.advanceToAsync !== "function"
  ) {
    throw new TypeError("Invalid test clock");
  }
  if (typeof predicate !== "function") {
    throw new TypeError("Predicate must be a function");
  }

  const fields = readPlainOptions(options, POLL_OPTION_KEYS, "Invalid clock poll options");
  for (const key of POLL_OPTION_KEYS) {
    if (!Object.hasOwn(fields, key)) {
      throw new TypeError("Invalid clock poll options");
    }
  }
  const { deadlineMs, maxElapsedMs, maxSteps } = fields;
  if (
    typeof deadlineMs !== "number" ||
    !Number.isSafeInteger(deadlineMs) ||
    deadlineMs < 0 ||
    typeof maxElapsedMs !== "number" ||
    !Number.isSafeInteger(maxElapsedMs) ||
    maxElapsedMs < 0 ||
    typeof maxSteps !== "number" ||
    !Number.isSafeInteger(maxSteps) ||
    maxSteps < 0
  ) {
    throw new RangeError("Invalid clock poll bounds");
  }

  const startedAt = clock.nowMs();
  if (!Number.isSafeInteger(startedAt) || startedAt < 0 || deadlineMs < startedAt) {
    throw new RangeError("Invalid clock poll deadline");
  }
  const elapsedLimit = Math.min(maxElapsedMs, deadlineMs - startedAt);
  const stopAt = startedAt + elapsedLimit;
  let steps = 0;

  function result(status, value) {
    const common = { status, steps, elapsedMs: clock.nowMs() - startedAt };
    return status === "satisfied" ? { ...common, value } : common;
  }

  let value = await predicate();
  if (value) {
    return result("satisfied", value);
  }

  while (true) {
    const now = clock.nowMs();
    const nextDue = clock.nextDueMs();
    if (nextDue !== undefined && nextDue <= stopAt) {
      if (steps >= maxSteps) {
        return result("step_budget");
      }
      const fired = await clock.runNextAsync();
      if (fired) {
        steps++;
      }
      value = await predicate();
      if (value) {
        return result("satisfied", value);
      }
      if (!fired && clock.nowMs() === now) {
        // The queue changed while awaiting another clock owner; avoid spinning.
        return result("deadline");
      }
      continue;
    }

    if (now < stopAt) {
      await clock.advanceToAsync(stopAt);
      value = await predicate();
      if (value) {
        return result("satisfied", value);
      }
    }
    return result("deadline");
  }
}
