import type { TestClock } from "./clock.mjs";

export interface SlowReaderOptions {
  readonly clock: TestClock;
  readonly maxCaptureBytes?: number;
  readonly maxCreditBytes?: number;
  readonly maxPendingBytes?: number;
  readonly drainDelayMs?: number;
  readonly withheld?: boolean;
}

export interface SlowReader {
  write(bytes: Uint8Array): Promise<void>;
  grantCredit(byteCount: number): number;
  withholdDrains(withheld?: boolean): void;
  pendingBytes(): number;
  availableCreditBytes(): number;
  capturedBytes(): Uint8Array;
  capturedByteCount(): number;
  omittedCaptureBytes(): number;
  isClosed(): boolean;
  close(reason?: Error): number;
}

export declare function createSlowReader(options: SlowReaderOptions): SlowReader;
