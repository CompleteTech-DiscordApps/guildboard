declare const fixtureSubscriptionHandleBrand: unique symbol;

export type FixtureSdkEvent = "ready" | "viewport" | "layout" | "reconnect" | "disconnect";

export interface FixtureSdkSubscriptionHandle {
  readonly [fixtureSubscriptionHandleBrand]: never;
}

export interface FixtureSdkSubscription {
  unsubscribe(): Promise<void>;
}

export interface FixtureSdkRegistration {
  readonly handle: FixtureSdkSubscriptionHandle;
  readonly promise: Promise<FixtureSdkSubscription>;
}

export interface FakeSdkSubscriptionDelay {
  register(
    event: FixtureSdkEvent,
    listener: (payload: unknown) => void,
  ): FixtureSdkRegistration;
  activate(handle: FixtureSdkSubscriptionHandle): void;
  resolveRegistration(handle: FixtureSdkSubscriptionHandle): void;
  rejectRegistration(handle: FixtureSdkSubscriptionHandle, error: Error): void;
  resolveUnsubscription(handle: FixtureSdkSubscriptionHandle): void;
  rejectUnsubscription(handle: FixtureSdkSubscriptionHandle, error: Error): void;
  emit(event: FixtureSdkEvent, payload?: unknown): void;
  activeRegistrations(): readonly FixtureSdkSubscriptionHandle[];
  pendingUnsubscriptions(): readonly FixtureSdkSubscriptionHandle[];
  failedUnsubscriptions(): readonly FixtureSdkSubscriptionHandle[];
}

export declare function createFakeSdkSubscriptionDelay(): FakeSdkSubscriptionDelay;
