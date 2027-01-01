const RESPONSE_ERROR = "Scripted upload response rejected";
const CANCEL_ERROR = "Scripted upload cancelled";
const MAX_BYTES = Number.MAX_SAFE_INTEGER;

const OPTION_KEYS = new Set([
  "clock",
  "payloadBytes",
  "increments",
  "totalVisible",
  "incrementDelayMs",
  "responseDelayMs",
  "rejectResponse",
]);

function validateOptions(options) {
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new TypeError("Invalid network upload fixture options");
  }
  const keys = Reflect.ownKeys(options);
  if (keys.some((key) => typeof key !== "string" || !OPTION_KEYS.has(key))) {
    throw new TypeError("Invalid network upload fixture options");
  }
  const fields = {};
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError("Invalid network upload fixture options");
    }
    fields[key] = descriptor.value;
  }

  const { clock, payloadBytes, increments } = fields;
  if (
    typeof clock !== "object" || clock === null ||
    typeof clock.setTimeout !== "function" || typeof clock.clearTimeout !== "function"
  ) {
    throw new TypeError("A deterministic test clock is required");
  }
  if (!Number.isSafeInteger(payloadBytes) || payloadBytes < 0) {
    throw new RangeError("payloadBytes must be a nonnegative safe integer");
  }
  if (!Array.isArray(increments)) {
    throw new TypeError("increments must be an array");
  }
  const copiedIncrements = [...increments];
  if (copiedIncrements.some((value) => !Number.isSafeInteger(value) || value <= 0)) {
    throw new RangeError("increments must contain positive safe integers");
  }
  const incrementTotal = copiedIncrements.reduce((total, value) => total + value, 0);
  if (!Number.isSafeInteger(incrementTotal) || incrementTotal !== payloadBytes) {
    throw new RangeError("increments must sum to payloadBytes");
  }
  const totalVisible = fields.totalVisible === undefined ? true : fields.totalVisible;
  if (typeof totalVisible !== "boolean") {
    throw new TypeError("totalVisible must be a boolean");
  }
  const incrementDelayMs = fields.incrementDelayMs === undefined ? 1 : fields.incrementDelayMs;
  const responseDelayMs = fields.responseDelayMs === undefined ? 1 : fields.responseDelayMs;
  for (const delay of [incrementDelayMs, responseDelayMs]) {
    if (!Number.isSafeInteger(delay) || delay < 0) {
      throw new RangeError("fixture delays must be nonnegative safe integers");
    }
  }
  if (fields.rejectResponse !== undefined && typeof fields.rejectResponse !== "boolean") {
    throw new TypeError("rejectResponse must be a boolean");
  }
  return {
    clock,
    payloadBytes,
    increments: copiedIncrements,
    totalVisible,
    incrementDelayMs,
    responseDelayMs,
    rejectResponse: fields.rejectResponse === true,
  };
}

/**
 * Schedule transport progress and the upload response on a supplied test clock.
 * No payload bytes or storage state are created or retained by this fixture.
 */
export function createFixtureNetworkUploadProgress(options) {
  const config = validateOptions(options);
  const events = [];
  const timers = new Set();
  let sentBytes = 0;
  let progressCount = 0;
  let terminal;
  let responseSettlements = 0;
  let resolveResponse;
  let rejectResponse;
  const response = new Promise((resolve, reject) => {
    resolveResponse = resolve;
    rejectResponse = reject;
  });

  function clearTimers() {
    for (const timer of timers) config.clock.clearTimeout(timer);
    timers.clear();
  }

  function schedule(callback, delayMs) {
    let timer;
    timer = config.clock.setTimeout(() => {
      timers.delete(timer);
      callback();
    }, delayMs);
    timers.add(timer);
    return timer;
  }

  function settle(kind) {
    if (terminal !== undefined) return false;
    terminal = kind;
    responseSettlements += 1;
    clearTimers();
    if (kind === "response-resolved") {
      events.push(Object.freeze({ type: "response", outcome: "resolved", status: 200 }));
      resolveResponse(Object.freeze({ status: 200 }));
    } else {
      const cancelled = kind === "cancelled";
      events.push(Object.freeze({ type: "response", outcome: cancelled ? "cancelled" : "rejected" }));
      rejectResponse(new Error(cancelled ? CANCEL_ERROR : RESPONSE_ERROR));
    }
    return true;
  }

  function notifyProgress(loaded) {
    if (terminal !== undefined) return false;
    if (!Number.isSafeInteger(loaded) || loaded < sentBytes || loaded > config.payloadBytes) {
      throw new RangeError("progress must be monotonic and within payloadBytes");
    }
    sentBytes = loaded;
    progressCount += 1;
    const event = { type: "progress", loaded };
    if (config.totalVisible) event.total = config.payloadBytes;
    events.push(Object.freeze(event));
    return true;
  }

  try {
    if (config.payloadBytes === 0) {
      schedule(() => notifyProgress(0), config.incrementDelayMs);
    } else {
      let cumulativeBytes = 0;
      config.increments.forEach((increment, index) => {
        cumulativeBytes += increment;
        const loaded = cumulativeBytes;
        schedule(
          () => notifyProgress(loaded),
          config.incrementDelayMs * (index + 1),
        );
      });
    }
    schedule(
      () => settle(config.rejectResponse ? "response-rejected" : "response-resolved"),
      config.responseDelayMs,
    );
  } catch (error) {
    clearTimers();
    throw error;
  }

  return Object.freeze({
    response,
    cancel: () => settle("cancelled"),
    /** Simulate a transport callback, including one retained past cancellation. */
    notifyProgress,
    get events() {
      return Object.freeze([...events]);
    },
    observe() {
      return Object.freeze({
        payloadBytes: config.payloadBytes,
        sentBytes,
        progressCount,
        totalVisible: config.totalVisible,
        responseSettlements,
        terminal,
        pendingTimers: timers.size,
      });
    },
  });
}
