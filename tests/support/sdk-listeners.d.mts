import type { FakeEmbeddedSdk } from "./discord.mjs";

/** Count-only listener observations for one SDK fixture lifecycle. */
export interface FakeSdkListenerSnapshot {
  readonly activeRegistrations: number;
  readonly callbackDeliveries: number;
}

/** An SDK facade whose registrations and callback deliveries are lifecycle-scoped. */
export interface ObservedFakeEmbeddedSdkLifecycle extends FakeEmbeddedSdk {
  snapshot(): FakeSdkListenerSnapshot;
  /** Unsubscribe registrations owned by this lifecycle; safe to call repeatedly. */
  dispose(): void;
}

/** Creates an observer that can start independent fixture lifecycles. */
export interface ObservedFakeEmbeddedSdk {
  beginLifecycle(): ObservedFakeEmbeddedSdkLifecycle;
}

export declare function createObservedFakeEmbeddedSdk(): ObservedFakeEmbeddedSdk;
