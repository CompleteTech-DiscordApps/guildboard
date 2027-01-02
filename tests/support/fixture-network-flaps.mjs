import { types } from "node:util";
import { ActivityReconnect } from "../../apps/activity/src/reconnect.ts";
import { createTestClock, readPlainOptions } from "./clock.mjs";
import { createConnectivityFixture } from "./connectivity.mjs";

const CHANGE_FIELDS = new Set(["at", "online"]);
const MAX_CHANGES = 4_096;

/**
 * Drive only delivered hints, including repeated online events. Each { at, online }
 * uses a millisecond offset from schedule(). Step the clock asynchronously so
 * promise continuations run between hints, even at the same timestamp.
 * Each attempt has independent resolve/reject controls that remain usable after abort.
 * One run accepts up to 4,096 scripted changes and cancels only its own queued work.
 */
export function createFixtureNetworkFlaps({
  clock = createTestClock(),
  connectivity = createConnectivityFixture({ clock }),
  timeoutMs = 5_000,
} = {}) {
  const entries = [];
  const attempts = [];
  const cancellations = [];
  let disposed = false;
  let lastState;
  let pendingReconnects = 0;

  function record(event) {
    entries.push(Object.freeze({ at: clock.monotonicMs(), ...event }));
  }

  const sdk = {
    reconnect(signal) {
      const { promise, resolve, reject } = Promise.withResolvers();
      attempts.push(Object.freeze({ signal, resolve, reject }));
      record({ sdkAttempt: attempts.length });
      return promise;
    },
  };
  const adapter = new ActivityReconnect(sdk, clock, timeoutMs);

  function observeState() {
    const state = adapter.state;
    if (state === lastState) return;
    lastState = state;
    record({ state });
  }

  observeState();
  const unsubscribe = connectivity.subscribe((online) => {
    record({ hint: online });
    if (online) {
      // The adapter can finish on abort while the simulated SDK is still pending.
      pendingReconnects++;
      void adapter.reconnect().finally(() => {
        pendingReconnects--;
        observeState();
      });
    } else {
      adapter.offline();
    }
    observeState();
  });

  return Object.freeze({
    adapter,
    clock,
    connectivity,
    get attempts() {
      return attempts.slice();
    },
    get pendingReconnects() {
      return pendingReconnects;
    },
    transcript() {
      return entries.slice();
    },
    schedule(changes) {
      if (disposed) throw new Error("Network fixture disposed");
      if (types.isProxy(changes) || !Array.isArray(changes)) {
        throw new TypeError("Expected an array of network changes");
      }
      if (changes.length > MAX_CHANGES - cancellations.length) {
        throw new RangeError("Too many changes in one network fixture");
      }

      // queueChange returns an idempotent cancel function, even after delivery.
      const start = cancellations.length;
      try {
        for (let index = 0; index < changes.length; index++) {
          const change = Object.getOwnPropertyDescriptor(changes, index)?.value;
          const { at, online } = readPlainOptions(change, CHANGE_FIELDS, "Invalid network change");
          if (at === undefined) throw new TypeError("Missing network change offset");
          cancellations.push(connectivity.queueChange(online, at));
        }
      } catch (error) {
        for (const cancel of cancellations.splice(start)) cancel();
        throw error;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      for (const cancel of cancellations.splice(0)) cancel();
      adapter.offline();
      observeState();
    },
  });
}
