import { types } from "node:util";
import {
  DEFAULT_INITIAL_EPOCH_MS,
  MAX_EPOCH_MS,
  MAX_TIMER_DELAY_MS,
  createTestClock,
  parseUtcTimestampMs,
  readPlainOptions,
} from "./clock.mjs";
import {
  COUNTER_PATTERN,
  DECIMAL_ID_PATTERN,
  U64_MAX,
  UUID_V4_PATTERN,
  createTestCounter,
  createTestIdSource,
} from "./ids.mjs";

export {
  COUNTER_PATTERN,
  DECIMAL_ID_PATTERN,
  DEFAULT_INITIAL_EPOCH_MS,
  MAX_EPOCH_MS,
  MAX_TIMER_DELAY_MS,
  U64_MAX,
  UUID_V4_PATTERN,
  createTestClock,
  createTestCounter,
  createTestIdSource,
  parseUtcTimestampMs,
};

const SUPPORT_OPTION_KEYS = new Set([
  "clock",
  "ids",
  "initialTime",
  "initialMonotonicMs",
  "maxTimers",
  "maxSteps",
  "available",
  "seed",
  "namespace",
  "maxIssued",
]);

const CLOCK_SHORTHAND_KEYS = [
  "initialTime",
  "initialMonotonicMs",
  "maxTimers",
  "maxSteps",
  "available",
];
const ID_SHORTHAND_KEYS = ["seed", "namespace", "maxIssued"];

function resolveAfterHook(candidate) {
  if (typeof candidate !== "object" || candidate === null || types.isProxy(candidate)) {
    return undefined;
  }
  let cursor = candidate;
  for (let depth = 0; cursor !== null && depth < 6; depth++) {
    if (types.isProxy(cursor)) {
      return undefined;
    }
    const descriptor = Object.getOwnPropertyDescriptor(cursor, "after");
    if (descriptor) {
      return Object.hasOwn(descriptor, "value") && typeof descriptor.value === "function"
        ? descriptor.value
        : undefined;
    }
    cursor = Object.getPrototypeOf(cursor);
  }
  return undefined;
}

export function createTestSupport(contextOrOptions = undefined, maybeOptions = undefined) {
  let lifecycleContext;
  let afterHook;
  let rawOptions;

  if (arguments.length > 2) {
    throw new TypeError("Invalid test support arguments");
  }

  const detectedAfter = resolveAfterHook(contextOrOptions);
  if (detectedAfter !== undefined) {
    lifecycleContext = contextOrOptions;
    afterHook = detectedAfter;
    rawOptions = maybeOptions;
  } else {
    if (maybeOptions !== undefined) {
      throw new TypeError("Invalid test context for createTestSupport");
    }
    rawOptions = contextOrOptions;
  }

  const fields = readPlainOptions(rawOptions, SUPPORT_OPTION_KEYS, "Invalid test support options");
  const hasClockShorthand = CLOCK_SHORTHAND_KEYS.some((key) => fields[key] !== undefined);
  const hasIdShorthand = ID_SHORTHAND_KEYS.some((key) => fields[key] !== undefined);

  if (fields.clock !== undefined && hasClockShorthand) {
    throw new TypeError("Specify either nested clock options or top-level clock options, not both");
  }
  if (fields.ids !== undefined && hasIdShorthand) {
    throw new TypeError("Specify either nested ids options or top-level ids options, not both");
  }

  const clockOptions =
    fields.clock !== undefined
      ? fields.clock
      : Object.fromEntries(
          CLOCK_SHORTHAND_KEYS.filter((key) => fields[key] !== undefined).map((key) => [
            key,
            fields[key],
          ]),
        );

  const idOptions =
    fields.ids !== undefined
      ? fields.ids
      : Object.fromEntries(
          ID_SHORTHAND_KEYS.filter((key) => fields[key] !== undefined).map((key) => [
            key,
            fields[key],
          ]),
        );

  const clock = createTestClock(clockOptions);
  const ids = createTestIdSource(idOptions);

  if (afterHook !== undefined) {
    Reflect.apply(afterHook, lifecycleContext, [
      () => {
        clock.clearAll();
      },
    ]);
  }

  return Object.freeze({
    clock,
    ids,
    createCounter(counterOptions = undefined) {
      return createTestCounter(counterOptions);
    },
  });
}

export {
  FakeDiscordError,
  createDiscordFixtures,
  createFakeDiscord,
  createFakeEmbeddedSdk,
} from "./discord.mjs";
