import { createTestClock } from "./clock.mjs";
import { createFakeEmbeddedSdk } from "./discord.mjs";

const EVENTS = new Set(["ready", "viewport", "layout", "disconnect", "reconnect"]);
const DEFAULT_MAX_EVENTS = 256;
const DEFAULT_MAX_OFFSET_MS = 86_400_000;
const PLAN_KEYS = new Set(["at", "event", "payload"]);

function readEntry(entry) {
  if (
    typeof entry !== "object" ||
    entry === null ||
    Array.isArray(entry) ||
    Object.getPrototypeOf(entry) !== Object.prototype
  ) {
    throw new TypeError("Invalid SDK schedule entry");
  }
  const keys = Reflect.ownKeys(entry);
  if (keys.some((key) => typeof key !== "string" || !PLAN_KEYS.has(key))) {
    throw new TypeError("Invalid SDK schedule entry");
  }
  const values = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(entry, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError("Invalid SDK schedule entry");
    }
    values[key] = descriptor.value;
  }
  if (
    !Object.hasOwn(values, "at") ||
    !Number.isSafeInteger(values.at) ||
    values.at < 0 ||
    !Object.hasOwn(values, "event") ||
    typeof values.event !== "string" ||
    !EVENTS.has(values.event)
  ) {
    throw new TypeError("Invalid SDK schedule entry");
  }
  return values;
}

export function createSdkSchedule({
  sdk = createFakeEmbeddedSdk(),
  clock = createTestClock(),
  maxEvents = DEFAULT_MAX_EVENTS,
  maxOffsetMs = DEFAULT_MAX_OFFSET_MS,
} = {}) {
  if (
    !sdk || typeof sdk.emit !== "function" ||
    !clock || typeof clock.setTimeout !== "function" ||
    typeof clock.clearTimeout !== "function" ||
    typeof clock.advanceBy !== "function" ||
    !Number.isSafeInteger(maxEvents) || maxEvents < 1 || maxEvents > 4096 ||
    !Number.isSafeInteger(maxOffsetMs) || maxOffsetMs < 0 || maxOffsetMs > 2_147_483_647
  ) {
    throw new TypeError("Invalid SDK schedule options");
  }

  const ownedHandles = new Set();
  let disposed = false;

  const run = {
    sdk,
    clock,
    schedule(plan) {
      if (disposed) throw new Error("SDK schedule disposed");
      if (!Array.isArray(plan) || Object.getPrototypeOf(plan) !== Array.prototype) {
        throw new TypeError("Invalid SDK schedule plan");
      }
      if (plan.length > maxEvents) throw new RangeError("SDK schedule is too large");

      // Read own data properties only, so sparse/accessor entries cannot get
      // past validation or run caller code before any timer is registered.
      const entries = [];
      for (let index = 0; index < plan.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(plan, String(index));
        if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
          throw new TypeError("Invalid SDK schedule plan");
        }
        entries.push(readEntry(descriptor.value));
      }
      if (Reflect.ownKeys(plan).length !== plan.length + 1) {
        throw new TypeError("Invalid SDK schedule plan");
      }
      if (entries.some(({ at }) => at > maxOffsetMs)) {
        throw new RangeError("SDK schedule offset is too large");
      }
      const snapshot = entries.map(({ at, event, payload }) => ({
        at,
        event,
        payload: structuredClone(payload),
      }));

      const installed = [];
      try {
        for (const item of snapshot) {
          const handle = clock.setTimeout(() => {
            if (!disposed) sdk.emit(item.event, item.payload);
          }, item.at);
          installed.push(handle);
        }
      } catch (error) {
        for (const handle of installed) {
          try {
            clock.clearTimeout(handle);
          } catch {
            // Continue clearing other handles; retain the installation error.
          }
        }
        throw error;
      }
      for (const handle of installed) ownedHandles.add(handle);
      return run;
    },
    stepBy(milliseconds) {
      if (disposed) throw new Error("SDK schedule disposed");
      return clock.advanceBy(milliseconds);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      let firstError;
      for (const handle of ownedHandles) {
        try {
          clock.clearTimeout(handle);
        } catch (error) {
          firstError ??= error;
        }
      }
      ownedHandles.clear();
      if (firstError) throw firstError;
    },
  };

  return Object.freeze(run);
}
