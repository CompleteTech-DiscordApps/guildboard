export interface SdkRateBucketLimit {
  readonly capacity: number;
  readonly windowMs: number;
}

export interface SdkRateClock {
  nowMs(): number;
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface SdkRateWindowObservation {
  readonly bucket: string;
  readonly remaining: number;
  readonly resetAtMs: number;
  readonly blockedRequests: number;
  readonly sharedPauseUntilMs: number;
}

export interface SdkRateWindow {
  request(
    bucket: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<{ readonly bucket: string; readonly admittedAtMs: number; readonly waitedMs: number }>;
  observe(bucket: string): SdkRateWindowObservation;
  setSharedPauseUntil(untilMs: number): number;
}

export declare function createSdkRateWindow(options: {
  readonly clock: SdkRateClock;
  readonly limits: Readonly<Record<string, SdkRateBucketLimit>>;
  readonly sharedPauseUntilMs?: number;
}): SdkRateWindow;
