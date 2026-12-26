/** Client lifecycle feedback. Authority is established by the server. */
export type ReconnectState = "offline" | "reconnecting" | "connected" | "timed_out";

export interface ReconnectSdk {
  reconnect(signal: AbortSignal): Promise<void>;
}

export interface ReconnectClock {
  setTimeout(callback: () => void, milliseconds: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** Coordinates one SDK reconnect attempt at a time. */
export class ActivityReconnect {
  private currentState: ReconnectState = "offline";
  private active: { controller: AbortController; timeout?: unknown } | undefined;

  private readonly sdk: ReconnectSdk;
  private readonly clock: ReconnectClock;
  private readonly timeoutMs: number;

  constructor(sdk: ReconnectSdk, clock: ReconnectClock, timeoutMs: number) {
    this.sdk = sdk;
    this.clock = clock;
    this.timeoutMs = timeoutMs;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) {
      throw new RangeError("Invalid reconnect timeout");
    }
  }

  get state(): ReconnectState {
    return this.currentState;
  }

  offline(): void {
    const previous = this.active;
    this.active = undefined;
    this.currentState = "offline";
    this.dispose(previous);
  }

  async reconnect(): Promise<void> {
    const previous = this.active;
    const operation = { controller: new AbortController(), timeout: undefined as unknown };
    this.active = operation;
    this.currentState = "reconnecting";
    this.dispose(previous);
    if (this.active !== operation) return;

    try {
      operation.timeout = this.clock.setTimeout(() => {
        if (this.active !== operation) return;
        this.active = undefined;
        this.currentState = "timed_out";
        this.dispose(operation);
      }, this.timeoutMs);
    } catch {
      if (this.active !== operation) return;
      this.active = undefined;
      this.currentState = "offline";
      this.dispose(operation, false);
      return;
    }
    if (this.active !== operation) {
      this.dispose(operation);
      return;
    }

    try {
      const cancelled = new Promise<void>((resolve) => {
        operation.controller.signal.addEventListener("abort", () => resolve(), { once: true });
      });
      await Promise.race([this.sdk.reconnect(operation.controller.signal), cancelled]);
      if (this.active !== operation) return;
      this.active = undefined;
      this.currentState = "connected";
      this.dispose(operation, false);
    } catch {
      if (this.active !== operation) return;
      this.active = undefined;
      this.currentState = "offline";
      this.dispose(operation, false);
    }
  }

  private dispose(
    operation: { controller: AbortController; timeout?: unknown } | undefined,
    abort = true,
  ): void {
    if (!operation) return;
    const timeout = operation.timeout;
    operation.timeout = undefined;
    if (timeout !== undefined) this.clock.clearTimeout(timeout);
    if (abort) operation.controller.abort();
  }
}
