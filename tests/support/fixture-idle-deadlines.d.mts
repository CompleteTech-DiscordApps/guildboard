export interface IdleDeadline {
  readonly didTimeout: boolean;
  timeRemaining(): number;
  consume(milliseconds: number): number;
}

export interface IdleTurnResult {
  readonly callbacksRun: number;
  readonly remainingTimeMs: number;
  readonly pendingCount: number;
  readonly errors: readonly unknown[];
}

export interface IdleDeadlineQueue {
  requestIdleCallback(
    callback: (deadline: IdleDeadline) => void,
    options?: { timeout?: number },
  ): IdleCallbackHandle;
  cancelIdleCallback(handle: unknown): boolean;
  runTurn(options: { budgetMs: number; maxCallbacks?: number }): IdleTurnResult;
  pendingCount(): number;
  clear(): number;
}

export interface IdleCallbackHandle {
  readonly id: number;
}

export declare function createIdleDeadlineQueue(
  clock: { nowMs(): number },
  options?: { maxPending?: number },
): IdleDeadlineQueue;
