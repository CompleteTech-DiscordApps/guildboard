import { isDeepStrictEqual } from "node:util";
import { createTestClock, readPlainOptions } from "./clock.mjs";

const OPTION_KEYS = new Set([
  "actions",
  "deadlineMs",
  "capture",
  "cleanup",
  "clockOptions",
  "maxSchedules",
  "onFixture",
]);
const ACTION_KEYS = new Set(["name", "setup"]);
const DEFAULT_MAX_SCHEDULES = 120;
const MAX_ACTIONS = 8;

function invalid() {
  return new TypeError("Invalid race sweep options");
}

function validateActions(value) {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_ACTIONS) {
    throw invalid();
  }
  const names = new Set();
  return value.map((raw) => {
    const fields = readPlainOptions(raw, ACTION_KEYS, "Invalid race sweep action");
    if (
      Object.keys(fields).length !== 2 ||
      typeof fields.name !== "string" ||
      !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(fields.name) ||
      names.has(fields.name) ||
      typeof fields.setup !== "function"
    ) {
      throw invalid();
    }
    names.add(fields.name);
    return Object.freeze({ name: fields.name, setup: fields.setup });
  });
}

function permutations(items) {
  const result = [];
  const prefix = [];
  const used = new Array(items.length).fill(false);
  function visit() {
    if (prefix.length === items.length) {
      result.push([...prefix]);
      return;
    }
    for (let index = 0; index < items.length; index += 1) {
      if (used[index]) continue;
      used[index] = true;
      prefix.push(items[index]);
      visit();
      prefix.pop();
      used[index] = false;
    }
  }
  visit();
  return result;
}

function snapshotError(error, action = undefined) {
  const result = {
    name: error instanceof Error ? error.name : "Error",
    message: error instanceof Error ? error.message : String(error),
  };
  if (action !== undefined) result.action = action;
  return Object.freeze(result);
}

function divergenceEntry(schedule) {
  return Object.freeze({
    schedule: schedule.schedule,
    order: schedule.order,
    ...(Object.hasOwn(schedule, "observation") ? { observation: schedule.observation } : {}),
    ...(schedule.error ? { error: schedule.error } : {}),
    ...(schedule.cleanupError ? { cleanupError: schedule.cleanupError } : {}),
  });
}

function validateOptions(input) {
  let fields;
  try {
    fields = readPlainOptions(input, OPTION_KEYS, "Invalid race sweep options");
    const actions = validateActions(fields.actions);
    if (
      typeof fields.deadlineMs !== "number" ||
      !Number.isSafeInteger(fields.deadlineMs) ||
      fields.deadlineMs < 0 ||
      typeof fields.capture !== "function" ||
      (fields.cleanup !== undefined && typeof fields.cleanup !== "function") ||
      (fields.onFixture !== undefined && typeof fields.onFixture !== "function")
    ) {
      throw invalid();
    }
    const maxSchedules = fields.maxSchedules === undefined ? DEFAULT_MAX_SCHEDULES : fields.maxSchedules;
    if (!Number.isSafeInteger(maxSchedules) || maxSchedules < 1 || maxSchedules > 40_320) {
      throw invalid();
    }
    if (fields.clockOptions !== undefined) {
      readPlainOptions(fields.clockOptions, new Set([
        "initialTime", "initialMonotonicMs", "maxTimers", "maxSteps", "available",
      ]), "Invalid race sweep clock options");
    }
    return { ...fields, actions, maxSchedules };
  } catch {
    throw invalid();
  }
}

/**
 * Run every bounded registration order against a fresh deterministic test clock.
 * The capture callback owns observation normalization; its returned value is
 * copied before cleanup and compared structurally across schedules.
 */
export async function createFixtureClockRaceSweep(input) {
  const options = validateOptions(input);
  const orders = permutations(options.actions);
  if (orders.length > options.maxSchedules) {
    throw new RangeError("Permutation budget exceeded");
  }

  const schedules = [];
  for (let schedule = 0; schedule < orders.length; schedule += 1) {
    const order = orders[schedule].map(({ name }) => name);
    const clock = createTestClock(options.clockOptions);
    const state = { events: [] };
    const context = Object.freeze({ clock, state, order: Object.freeze([...order]), schedule });
    let observation;
    let error;
    let setupFailed = false;
    try {
      await options.onFixture?.(context);
      for (const action of orders[schedule]) {
        try {
          await action.setup(context);
        } catch (cause) {
          error = snapshotError(cause, action.name);
          setupFailed = true;
          break;
        }
      }
      if (!setupFailed) {
        const fired = await clock.advanceByAsync(options.deadlineMs);
        observation = structuredClone(await options.capture(context));
        schedules.push({ schedule, order, fired, observation, pending: clock.pendingCount() });
      } else {
        schedules.push({ schedule, order, error, fired: 0, pending: clock.pendingCount() });
      }
    } catch (cause) {
      error = snapshotError(cause);
      schedules.push({ schedule, order, error, fired: 0, pending: clock.pendingCount() });
    } finally {
      try {
        await options.cleanup?.(context);
      } catch (cause) {
        const cleanupError = snapshotError(cause);
        const current = schedules.at(-1);
        current.cleanupError = cleanupError;
      } finally {
        clock.clearAll();
      }
    }
  }

  let firstDivergence;
  for (let left = 0; left < schedules.length && !firstDivergence; left += 1) {
    for (let right = left + 1; right < schedules.length; right += 1) {
      if (!isDeepStrictEqual(schedules[left].observation, schedules[right].observation) ||
          !isDeepStrictEqual(schedules[left].error, schedules[right].error) ||
          !isDeepStrictEqual(schedules[left].cleanupError, schedules[right].cleanupError)) {
        firstDivergence = {
          left: divergenceEntry(schedules[left]),
          right: divergenceEntry(schedules[right]),
        };
        break;
      }
    }
  }
  const equivalent = firstDivergence === undefined;
  return Object.freeze({
    equivalent,
    schedules: Object.freeze(schedules.map((entry) => Object.freeze(entry))),
    ...(firstDivergence ? { firstDivergence: Object.freeze(firstDivergence) } : {}),
  });
}
