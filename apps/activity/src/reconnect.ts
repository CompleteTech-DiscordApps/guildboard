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
  private attempt = 0;
  private controller: AbortController | undefined;
  private timeout: unknown;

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
    this.cancel();
    this.currentState = "offline";
  }

  async reconnect(): Promise<void> {
    this.cancel();
    const attempt = this.attempt;
    const controller = new AbortController();
    this.controller = controller;
    this.currentState = "reconnecting";

    this.timeout = this.clock.setTimeout(() => {
      if (this.attempt !== attempt) return;
      this.cancel();
      this.currentState = "timed_out";
    }, this.timeoutMs);

    try {
      const cancelled = new Promise<void>((resolve) => {
        controller.signal.addEventListener("abort", () => resolve(), { once: true });
      });
      await Promise.race([this.sdk.reconnect(controller.signal), cancelled]);
      if (this.attempt !== attempt) return;
      this.clearTimer();
      this.controller = undefined;
      this.currentState = "connected";
    } catch {
      if (this.attempt !== attempt) return;
      this.clearTimer();
      this.controller = undefined;
      this.currentState = "offline";
    }
  }

  private clearTimer(): void {
    if (this.timeout !== undefined) {
      this.clock.clearTimeout(this.timeout);
      this.timeout = undefined;
    }
  }

  private cancel(): void {
    this.attempt += 1;
    this.clearTimer();
    this.controller?.abort();
    this.controller = undefined;
  }
}
