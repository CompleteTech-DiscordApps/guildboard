import { MAX_TIMER_DELAY_MS } from "./clock.mjs";
import { createFakeEmbeddedSdk } from "./discord.mjs";

const MAX_LISTENERS = 4_096;
const MAX_IN_FLIGHT = 4_096;

/**
 * Test-only scopes sharing a fake event source. Mount once per view, even on
 * the same board. A listener returns its work and uses the supplied publish
 * function for synchronous updates with cloneable fixture data. Use advanceByAsync
 * to observe promise settlements between simulated timers.
 */
export function createFixtureSdkCallbackDrain({ clock, deadlineMs, maxInFlight = 64 } = {}) {
  if (typeof clock?.setTimeout !== "function" || typeof clock.clearTimeout !== "function")
    throw new TypeError("Invalid fixture clock");
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > MAX_TIMER_DELAY_MS)
    throw new RangeError("Invalid fixture drain deadline");
  if (!Number.isSafeInteger(maxInFlight) || maxInFlight < 1 || maxInFlight > MAX_IN_FLIGHT)
    throw new RangeError("Invalid fixture callback limit");

  const sdk = createFakeEmbeddedSdk();

  function mount(render) {
    if (typeof render !== "function") throw new TypeError("Invalid fixture publisher");
    const subscriptions = new Set();
    const pending = new Set();
    const drain = Promise.withResolvers();
    let state = "active";
    let timer;
    let fulfilled = 0;
    let rejected = 0;
    let refused = 0;
    let abandoned = 0;

    function snapshot() {
      return Object.freeze({
        state,
        listeners: subscriptions.size,
        inFlight: pending.size,
        fulfilled,
        rejected,
        refused,
        abandoned,
      });
    }

    function finish(outcome) {
      if (state !== "draining") return;
      state = outcome;
      if (timer !== undefined && outcome === "drained") {
        try {
          clock.clearTimeout(timer);
        } catch {
          state = "timer_failed";
        }
      }
      timer = undefined;
      abandoned = pending.size;
      pending.clear();
      drain.resolve(snapshot());
    }

    async function invoke(listener, payload) {
      if (pending.size >= maxInFlight) {
        refused += 1;
        return;
      }
      // Reserve before calling user code. It can emit again or dispose the
      // view before returning a promise, including one shared by two calls.
      const controller = new AbortController();
      pending.add(controller);
      function publish(value) {
        if (state !== "active" || !pending.has(controller)) return false;
        // A continuation can still mutate its own data. Copy it and recheck
        // the view because a getter can retire it during structuredClone.
        const copy = structuredClone(value);
        if (state !== "active") return false;
        render(copy);
        return true;
      }

      let failed = false;
      try {
        const result = listener(payload, { signal: controller.signal, publish });
        if (typeof result?.then === "function") await result;
      } catch {
        failed = true;
      }
      // Keep observing rejections after the deadline without revising its receipt.
      if (!pending.delete(controller)) return;
      if (failed) rejected += 1;
      else fulfilled += 1;
      if (state === "draining" && pending.size === 0) finish("drained");
    }

    function on(event, listener) {
      if (state !== "active") throw new Error("Fixture view is retired");
      if (typeof listener !== "function") throw new TypeError("Invalid fixture listener");
      if (subscriptions.size >= MAX_LISTENERS) throw new RangeError("Fixture listener limit");
      const off = sdk.on(event, (payload) => {
        // Preserve the fake SDK's dispatch snapshot across off(), but stop
        // even snapshotted listeners as soon as this view retires.
        if (state === "active") void invoke(listener, payload);
      });
      subscriptions.add(off);
      return () => {
        if (subscriptions.delete(off)) off();
      };
    }

    function dispose() {
      if (state !== "active") return drain.promise;
      state = "draining";
      render = undefined;
      for (const off of subscriptions) off();
      subscriptions.clear();
      if (pending.size === 0) {
        finish("drained");
      } else {
        // Abort handlers can reenter disposal and even advance the clock.
        const cancelling = [...pending];
        try {
          timer = clock.setTimeout(() => finish("deadline"), deadlineMs);
        } catch {
          finish("timer_failed");
        }
        for (const controller of cancelling) controller.abort();
      }
      return drain.promise;
    }

    return Object.freeze({ on, dispose, snapshot });
  }

  return Object.freeze({ mount, emit: sdk.emit });
}
