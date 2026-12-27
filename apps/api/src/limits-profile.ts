import type { ResourceProfileV1 } from "./resource-admission.js";

// ADR 0301 values are provisional pending load testing. Aggregate admission
// values are intentionally absent until an owner approves them.
export const LIMITS_V1 = Object.freeze({
  version: 1,
  frameBytes: 256 * 1024,
  commandBytes: 64 * 1024,
  compoundChanges: 100,
  inboundQueueBytes: 256 * 1024,
  durableQueueBytes: 1024 * 1024,
  boardElements: 10_000,
  operationsPerSecond: 30,
  operationBurst: 60,
});

export function resourceProfileFor(_resourceClass: string): ResourceProfileV1 | undefined {
  void _resourceClass;
  // The current admission API requires numeric global, guild and principal
  // limits for every class; none were selected in ADR 0301.
  return undefined;
}

/** Call within the board's atomic commit after authoritative counting is defined. */
export function evaluateBoardSize(
  current: number,
  change: number,
):
  | { readonly ok: true }
  | { readonly ok: false; readonly code: "RATE_LIMITED" | "DEPENDENCY_UNAVAILABLE" } {
  if (
    !Number.isSafeInteger(current) ||
    current < 0 ||
    !Number.isSafeInteger(change) ||
    change < -current
  ) {
    return { ok: false, code: "DEPENDENCY_UNAVAILABLE" };
  }
  if (change > 0 && change > LIMITS_V1.boardElements - current) {
    return { ok: false, code: "RATE_LIMITED" };
  }
  return { ok: true };
}
