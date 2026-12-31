import { createFakeEmbeddedSdk } from "./discord.mjs";

const events = new Set(["ready", "viewport", "layout", "reconnect", "disconnect"]);

export function createFakeSdkSubscriptionDelay() {
  const sdk = createFakeEmbeddedSdk();
  const registrations = new Map();

  function requireRegistration(handle) {
    const registration = registrations.get(handle);
    if (!registration) throw new TypeError("Unknown fixture registration handle");
    return registration;
  }

  function requireError(error) {
    if (!(error instanceof Error)) throw new TypeError("Invalid fixture failure");
  }

  return Object.freeze({
    register(event, listener) {
      if (!events.has(event) || typeof listener !== "function")
        throw new TypeError("Invalid fixture subscription");

      const handle = Object.freeze(Object.create(null));
      let resolve;
      let reject;
      const promise = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
      });
      registrations.set(handle, {
        event,
        listener,
        active: false,
        sdkUnsubscribe: undefined,
        registrationStatus: "pending",
        resolveRegistration: resolve,
        rejectRegistration: reject,
        unsubscribeStatus: "idle",
        unsubscribePromise: undefined,
        resolveUnsubscription: undefined,
        rejectUnsubscription: undefined,
      });
      return Object.freeze({ handle, promise });
    },

    activate(handle) {
      const registration = requireRegistration(handle);
      if (registration.active) throw new TypeError("Fixture registration is already active");
      registration.sdkUnsubscribe = sdk.on(registration.event, (payload) =>
        registration.listener(payload),
      );
      registration.active = true;
    },

    resolveRegistration(handle) {
      const registration = requireRegistration(handle);
      if (registration.registrationStatus !== "pending")
        throw new TypeError("Fixture registration is already settled");
      registration.registrationStatus = "resolved";
      registration.resolveRegistration(
        Object.freeze({
          unsubscribe() {
            if (registration.unsubscribePromise) return registration.unsubscribePromise;
            registration.unsubscribeStatus = "pending";
            registration.unsubscribePromise = new Promise((resolve, reject) => {
              registration.resolveUnsubscription = resolve;
              registration.rejectUnsubscription = reject;
            });
            return registration.unsubscribePromise;
          },
        }),
      );
    },

    rejectRegistration(handle, error) {
      const registration = requireRegistration(handle);
      requireError(error);
      if (registration.registrationStatus !== "pending")
        throw new TypeError("Fixture registration is already settled");
      registration.registrationStatus = "rejected";
      registration.rejectRegistration(error);
    },

    resolveUnsubscription(handle) {
      const registration = requireRegistration(handle);
      if (registration.unsubscribeStatus !== "pending")
        throw new TypeError("Fixture unsubscription is not pending");
      registration.sdkUnsubscribe?.();
      registration.active = false;
      registration.unsubscribeStatus = "resolved";
      registration.resolveUnsubscription();
    },

    rejectUnsubscription(handle, error) {
      const registration = requireRegistration(handle);
      requireError(error);
      if (registration.unsubscribeStatus !== "pending")
        throw new TypeError("Fixture unsubscription is not pending");
      registration.unsubscribeStatus = "rejected";
      registration.rejectUnsubscription(error);
    },

    emit(event, payload) {
      sdk.emit(event, payload);
    },

    activeRegistrations() {
      return Object.freeze(
        [...registrations]
          .filter(([, registration]) => registration.active)
          .map(([handle]) => handle),
      );
    },

    pendingUnsubscriptions() {
      return Object.freeze(
        [...registrations]
          .filter(([, registration]) => registration.unsubscribeStatus === "pending")
          .map(([handle]) => handle),
      );
    },

    failedUnsubscriptions() {
      return Object.freeze(
        [...registrations]
          .filter(([, registration]) => registration.unsubscribeStatus === "rejected")
          .map(([handle]) => handle),
      );
    },
  });
}
