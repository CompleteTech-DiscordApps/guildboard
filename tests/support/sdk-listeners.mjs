import { createFakeEmbeddedSdk } from "./discord.mjs";

/**
 * Create an isolated fake SDK with lifecycle-scoped listener accounting.
 * Listener and delivery counters contain no callback data or SDK payloads.
 */
export function createObservedFakeEmbeddedSdk() {
  const sdk = createFakeEmbeddedSdk();

  return Object.freeze({
    beginLifecycle() {
      const registrations = new Set();
      let callbackDeliveryCount = 0;
      let disposed = false;

      const lifecycle = {
        on(event, listener) {
          if (disposed) throw new Error("SDK listener lifecycle is disposed");
          if (typeof listener !== "function") throw new TypeError("Invalid event listener");
          let active = true;
          const wrapped = (payload) => {
            callbackDeliveryCount += 1;
            return Reflect.apply(listener, undefined, [payload]);
          };
          const unsubscribeSdk = sdk.on(event, wrapped);
          const registration = {
            unsubscribe() {
              if (!active) return;
              active = false;
              registrations.delete(registration);
              unsubscribeSdk();
            },
          };
          registrations.add(registration);
          return () => registration.unsubscribe();
        },
        emit(event, payload) {
          return sdk.emit(event, payload);
        },
        queueAuthorization(result) {
          return sdk.queueAuthorization(result);
        },
        authorize() {
          return sdk.authorize();
        },
        snapshot() {
          return Object.freeze({
            activeRegistrations: registrations.size,
            callbackDeliveries: callbackDeliveryCount,
          });
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          for (const registration of [...registrations]) registration.unsubscribe();
        },
      };

      return Object.freeze(lifecycle);
    },
  });
}
