import { createFakeEmbeddedSdk } from "./discord.mjs";

const EVENTS = new Set(["ready", "viewport", "layout", "reconnect", "disconnect"]);
const MAX_OWNED_REGISTRATIONS = 4_096;

export function createFakeSdkTeardown({ maxOwnedRegistrations = 256 } = {}) {
  if (
    !Number.isSafeInteger(maxOwnedRegistrations) ||
    maxOwnedRegistrations < 1 ||
    maxOwnedRegistrations > MAX_OWNED_REGISTRATIONS
  )
    throw new RangeError("Invalid fixture registration limit");

  const sdk = createFakeEmbeddedSdk();
  const registrations = new Map();
  const knownHandles = new WeakSet();
  let disposed = false;

  function requireActive() {
    if (disposed) throw new Error("Fixture SDK teardown is disposed");
  }

  function requireRegistration(handle) {
    const registration = registrations.get(handle);
    if (registration) return registration;
    if (knownHandles.has(handle)) return undefined;
    throw new TypeError("Unknown fixture registration handle");
  }

  return Object.freeze({
    on(event, listener) {
      requireActive();
      if (!EVENTS.has(event) || typeof listener !== "function")
        throw new TypeError("Invalid fixture SDK subscription");
      if (registrations.size >= maxOwnedRegistrations)
        throw new RangeError("Fixture registration capacity exceeded");

      const handle = Object.freeze(Object.create(null));
      const registration = {
        active: true,
        off: sdk.on(event, (payload) => listener(payload)),
        removal: undefined,
      };
      knownHandles.add(handle);
      registrations.set(handle, registration);
      return handle;
    },

    requestRemoval(handle) {
      requireActive();
      const registration = requireRegistration(handle);
      if (!registration) return Promise.resolve();
      if (!registration.active) return Promise.resolve();
      if (registration.removal?.status === "pending") return registration.removal.promise;

      let resolve;
      let reject;
      const promise = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
      });
      registration.removal = { status: "pending", promise, resolve, reject };
      return promise;
    },

    resolveRemoval(handle) {
      if (disposed) return;
      const registration = requireRegistration(handle);
      if (!registration) throw new TypeError("Fixture removal is not pending");
      const removal = registration.removal;
      if (removal?.status !== "pending") throw new TypeError("Fixture removal is not pending");
      registration.off();
      registration.active = false;
      removal.status = "resolved";
      registrations.delete(handle);
      removal.resolve();
    },

    rejectRemoval(handle, error) {
      if (disposed) return;
      if (!(error instanceof Error)) throw new TypeError("Invalid fixture removal failure");
      const registration = requireRegistration(handle);
      if (!registration) throw new TypeError("Fixture removal is not pending");
      const removal = registration.removal;
      if (removal?.status !== "pending") throw new TypeError("Fixture removal is not pending");
      removal.status = "rejected";
      removal.reject(error);
    },

    emit(event, payload = {}) {
      requireActive();
      sdk.emit(event, payload);
    },

    snapshot() {
      let activeListeners = 0;
      let pendingRemovals = 0;
      for (const registration of registrations.values()) {
        if (registration.active) activeListeners += 1;
        if (registration.removal?.status === "pending") pendingRemovals += 1;
      }
      return Object.freeze({ activeListeners, pendingRemovals });
    },

    cleanup() {
      if (disposed) return;
      disposed = true;
      for (const registration of registrations.values()) {
        if (registration.active) registration.off();
        registration.active = false;
        if (registration.removal?.status === "pending") {
          registration.removal.status = "resolved";
          registration.removal.resolve();
        }
      }
      registrations.clear();
    },
  });
}
