import { createFakeEmbeddedSdk } from "./discord.mjs";

const CONTEXT_KEYS = new Set(["userId", "guildId", "guildGeneration"]);

function normalizeContext(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("Invalid synthetic Activity context");
  }
  const keys = Reflect.ownKeys(value);
  if (
    keys.length !== CONTEXT_KEYS.size ||
    keys.some((key) => typeof key !== "string" || !CONTEXT_KEYS.has(key))
  ) {
    throw new TypeError("Invalid synthetic Activity context");
  }
  const { userId, guildId, guildGeneration } = value;
  if (
    typeof userId !== "string" ||
    !userId ||
    typeof guildId !== "string" ||
    !guildId ||
    !Number.isSafeInteger(guildGeneration) ||
    guildGeneration < 0
  ) {
    throw new TypeError("Invalid synthetic Activity context");
  }
  return Object.freeze({ userId, guildId, guildGeneration });
}

function sameContext(left, right) {
  return (
    left?.userId === right.userId &&
    left?.guildId === right.guildId &&
    left?.guildGeneration === right.guildGeneration
  );
}

/** Test-only driver; snapshots and completions are synthetic inputs. */
export function createActivityContextDriver({
  sdk = createFakeEmbeddedSdk(),
  clock,
  initialContext,
} = {}) {
  if (!sdk || typeof sdk.on !== "function" || typeof sdk.emit !== "function") {
    throw new TypeError("Invalid fake embedded SDK");
  }
  if (
    !clock ||
    typeof clock.setTimeout !== "function" ||
    typeof clock.clearTimeout !== "function" ||
    typeof clock.pendingCount !== "function"
  ) {
    throw new TypeError("Invalid deterministic clock");
  }

  let context = initialContext === undefined ? undefined : normalizeContext(initialContext);
  let nextAttempt = 0;
  let sleeping = false;
  let closed = false;
  let currentValue;
  const attempts = new Map();
  const owners = new Map();
  const traceEntries = [];
  const traceListeners = new Set();
  let sdkListenerCount = 0;

  function record(label, state) {
    const entry = Object.freeze({ attempt: label, state });
    traceEntries.push(entry);
    for (const listener of [...traceListeners]) listener(entry);
  }

  function cancelAttempt(attempt, state) {
    if (attempt.done) return;
    attempt.done = true;
    attempt.controller.abort();
    if (attempt.timer !== undefined) {
      clock.clearTimeout(attempt.timer);
      attempt.timer = undefined;
    }
    attempts.delete(attempt.label);
    record(attempt.label, state);
    attempt.resolve(undefined);
  }

  function invalidateAttempts() {
    for (const attempt of [...attempts.values()]) cancelAttempt(attempt, "obsolete");
    currentValue = undefined;
  }

  function setContext(snapshot) {
    if (closed) throw new Error("Activity context driver is closed");
    const next = normalizeContext(snapshot);
    if (!sameContext(context, next)) invalidateAttempts();
    context = next;
    return context;
  }

  function sleep() {
    if (closed || sleeping) return;
    sleeping = true;
    invalidateAttempts();
  }

  function resume(snapshot = context) {
    if (closed) throw new Error("Activity context driver is closed");
    if (snapshot === undefined) throw new TypeError("A context snapshot is required to resume");
    setContext(snapshot);
    sleeping = false;
  }

  function start(operation, { timeoutMs } = {}) {
    if (closed) throw new Error("Activity context driver is closed");
    if (sleeping) throw new Error("Activity context driver is sleeping");
    if (context === undefined) throw new Error("A synthetic context snapshot is required");
    if (typeof operation !== "function") throw new TypeError("Invalid deferred operation");
    if (timeoutMs !== undefined && (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0)) {
      throw new RangeError("Invalid attempt timeout");
    }

    const label = `attempt-${++nextAttempt}`;
    const owner = context;
    const controller = new AbortController();
    let resolveCompletion;
    const completion = new Promise((resolve) => {
      resolveCompletion = resolve;
    });
    const attempt = {
      label,
      owner,
      controller,
      done: false,
      resolve: resolveCompletion,
      timer: undefined,
    };
    attempts.set(label, attempt);
    owners.set(label, Object.freeze({
      userId: owner.userId,
      guildId: owner.guildId,
      guildGeneration: owner.guildGeneration,
    }));
    record(label, "started");
    if (timeoutMs !== undefined) {
      attempt.timer = clock.setTimeout(() => cancelAttempt(attempt, "timed_out"), timeoutMs);
    }

    let work;
    try {
      work = operation(Object.freeze({ context: owner, signal: controller.signal }));
    } catch (error) {
      work = Promise.reject(error);
    }
    Promise.resolve(work).then(
      (value) => {
        if (attempt.done) return;
        attempt.done = true;
        if (attempt.timer !== undefined) clock.clearTimeout(attempt.timer);
        attempts.delete(label);
        if (!closed && !sleeping && sameContext(context, owner)) {
          currentValue = value;
          record(label, "applied");
          resolveCompletion(value);
        } else {
          record(label, "obsolete");
          resolveCompletion(undefined);
        }
      },
      () => {
        if (attempt.done) return;
        attempt.done = true;
        if (attempt.timer !== undefined) clock.clearTimeout(attempt.timer);
        attempts.delete(label);
        record(label, "failed");
        resolveCompletion(undefined);
      },
    );
    return Object.freeze({ label, signal: controller.signal, completion });
  }

  function subscribe(listener) {
    if (closed) throw new Error("Activity context driver is closed");
    if (typeof listener !== "function") throw new TypeError("Invalid trace listener");
    traceListeners.add(listener);
    return () => traceListeners.delete(listener);
  }

  const offDisconnect = sdk.on("disconnect", sleep);
  sdkListenerCount += 1;
  const offReady = sdk.on("ready", () => {
    if (sleeping && context !== undefined) resume(context);
  });
  sdkListenerCount += 1;

  function teardown() {
    if (closed) return;
    closed = true;
    sleeping = true;
    invalidateAttempts();
    offDisconnect();
    offReady();
    sdkListenerCount = 0;
    traceListeners.clear();
  }

  return Object.freeze({
    sdk,
    setContext,
    switchContext: setContext,
    sleep,
    resume,
    start,
    subscribe,
    teardown,
    currentValue: () => currentValue,
    pendingCount: () => attempts.size,
    listenerCount: () => traceListeners.size,
    sdkListenerCount: () => sdkListenerCount,
    attemptOwner: (label) => {
      const owner = owners.get(label);
      return owner && { ...owner };
    },
    trace: () => traceEntries.map((entry) => ({ ...entry })),
  });
}
