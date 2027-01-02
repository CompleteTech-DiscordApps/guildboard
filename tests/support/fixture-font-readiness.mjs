const validFamily = (family) =>
  typeof family === "string" && family.trim().length > 0 && family.length <= 128;

const freezeCycle = (cycle) =>
  Object.freeze({
    id: cycle.id,
    requests: Object.freeze(
      [...cycle.requests.values()].map(({ family, status }) => Object.freeze({ family, status })),
    ),
  });

function createCycle(id) {
  let resolveReady;
  const readyPromise = new Promise((resolve) => {
    resolveReady = resolve;
  });
  return { id, requests: new Map(), readyPromise, resolveReady, completed: false };
}

/** Create an isolated, controllable model of font loading readiness for tests. */
export function createFixtureFontReadiness() {
  let cycle = createCycle(0);
  const listeners = new Set();

  function beginNextCycleIfComplete() {
    if (cycle.completed) cycle = createCycle(cycle.id + 1);
  }

  function request(family) {
    if (!validFamily(family)) throw new TypeError("Invalid fixture font family");
    beginNextCycleIfComplete();
    const existing = cycle.requests.get(family);
    if (existing) return existing.promise;

    let resolveRequest;
    let rejectRequest;
    const promise = new Promise((resolve, reject) => {
      resolveRequest = resolve;
      rejectRequest = reject;
    });
    cycle.requests.set(family, {
      family,
      status: "pending",
      promise,
      resolve: resolveRequest,
      reject: rejectRequest,
    });
    return promise;
  }

  function settle(family, status, reason) {
    if (!validFamily(family)) throw new TypeError("Invalid fixture font family");
    const face = cycle.requests.get(family);
    if (!face || face.status !== "pending") throw new Error("Font request is not pending");
    face.status = status;
    if (status === "loaded") face.resolve(Object.freeze({ family, status }));
    else face.reject(new Error(reason));
  }

  function completeCycle() {
    if (cycle.completed) throw new Error("Font loading cycle is already complete");
    if ([...cycle.requests.values()].some(({ status }) => status === "pending"))
      throw new Error("Font loading cycle has pending requests");

    cycle.completed = true;
    const event = freezeCycle(cycle);
    cycle.resolveReady(event);
    const callbackErrors = [];
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch (error) {
        callbackErrors.push(error);
      }
    }
    if (callbackErrors.length) throw new AggregateError(callbackErrors, "Font readiness subscriber failed");
    return event;
  }

  function subscribe(listener) {
    if (typeof listener !== "function") throw new TypeError("Invalid readiness subscriber");
    listeners.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners.delete(listener);
    };
  }

  return Object.freeze({
    request,
    loaded(family) {
      settle(family, "loaded");
    },
    failed(family, reason = "Fixture font failed") {
      if (typeof reason !== "string" || reason.length > 256)
        throw new TypeError("Invalid fixture font failure reason");
      settle(family, "failed", reason);
    },
    ready() {
      return cycle.readyPromise;
    },
    completeCycle,
    subscribe,
    snapshot() {
      return freezeCycle(cycle);
    },
  });
}
