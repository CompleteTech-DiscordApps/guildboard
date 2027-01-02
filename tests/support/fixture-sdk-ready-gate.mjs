const DEFAULT_MAX_CALLS = 64;
const MAX_CALLS = 4096;

function requireClock(clock) {
  if (
    clock === null ||
    typeof clock !== "object" ||
    typeof clock.setTimeout !== "function" ||
    typeof clock.clearTimeout !== "function"
  ) {
    throw new TypeError("Invalid fixture clock");
  }
  return clock;
}

function requireError(error) {
  if (!(error instanceof Error)) throw new TypeError("Invalid readiness failure");
  return error;
}

export function createFakeSdkReadyGate({ clock, maxCalls = DEFAULT_MAX_CALLS } = {}) {
  requireClock(clock);
  if (!Number.isSafeInteger(maxCalls) || maxCalls < 1 || maxCalls > MAX_CALLS) {
    throw new TypeError("Invalid fixture call trace limit");
  }

  const trace = [];
  let droppedCalls = 0;
  let state = "pending";
  let timer;
  let resolveReadiness;
  let rejectReadiness;
  const readiness = new Promise((resolve, reject) => {
    resolveReadiness = resolve;
    rejectReadiness = reject;
  });
  readiness.catch(() => {});

  function record(method) {
    if (trace.length === maxCalls) {
      droppedCalls += 1;
      return;
    }
    trace.push(Object.freeze({ sequence: trace.length + 1, method }));
  }

  function settle(nextState, error) {
    if (state !== "pending") throw new Error("Fixture readiness is already settled");
    state = nextState;
    if (timer !== undefined) {
      clock.clearTimeout(timer);
      timer = undefined;
    }
    if (nextState === "ready") {
      record("ready-resolved");
      resolveReadiness();
    } else {
      record(nextState === "cancelled" ? "ready-cancelled" : "ready-rejected");
      rejectReadiness(error);
    }
  }

  return Object.freeze({
    ready() {
      record("ready-invoked");
      return readiness;
    },
    call(method) {
      if (typeof method !== "string" || method.length < 1 || method.length > 64) {
        throw new TypeError("Invalid fixture method name");
      }
      record(method);
    },
    resolveReady() {
      settle("ready");
    },
    resolveReadyAfter(delayMs) {
      if (state !== "pending") throw new Error("Fixture readiness is already settled");
      if (timer !== undefined) throw new Error("Fixture readiness is already scheduled");
      timer = clock.setTimeout(() => {
        timer = undefined;
        if (state === "pending") settle("ready");
      }, delayMs);
    },
    rejectReady(error) {
      settle("rejected", requireError(error));
    },
    cancel() {
      settle("cancelled", Object.assign(new Error("Fixture readiness cancelled"), { name: "AbortError" }));
    },
    callTrace() {
      return Object.freeze([...trace]);
    },
    droppedCallCount() {
      return droppedCalls;
    },
    pendingTimerCount() {
      return timer === undefined ? 0 : 1;
    },
    status() {
      return state;
    },
  });
}
