declare const fixtureSdkRegistrationBrand: unique symbol;

export type FixtureSdkEvent = "ready" | "viewport" | "layout" | "reconnect" | "disconnect";

export interface FixtureSdkRegistrationHandle {
  readonly [fixtureSdkRegistrationBrand]: never;
}

export interface FixtureSdkTeardownSnapshot {
  readonly activeListeners: number;
  readonly pendingRemovals: number;
}

export interface FakeSdkTeardown {
  on(
    event: FixtureSdkEvent,
    listener: (payload: unknown) => void,
  ): FixtureSdkRegistrationHandle;
  requestRemoval(handle: FixtureSdkRegistrationHandle): Promise<void>;
  resolveRemoval(handle: FixtureSdkRegistrationHandle): void;
  rejectRemoval(handle: FixtureSdkRegistrationHandle, error: Error): void;
  emit(event: FixtureSdkEvent, payload?: unknown): void;
  snapshot(): FixtureSdkTeardownSnapshot;
  cleanup(): void;
}

export interface FakeSdkTeardownOptions {
  readonly maxOwnedRegistrations?: number;
}

export declare function createFakeSdkTeardown(
  options?: FakeSdkTeardownOptions,
): FakeSdkTeardown;
