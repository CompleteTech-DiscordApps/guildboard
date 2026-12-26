import { LIMITS_V1 } from "./limits-profile.js";

export type RateDecision =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: "DEPENDENCY_UNAVAILABLE" }
  | { readonly ok: false; readonly code: "RATE_LIMITED"; readonly retryAfterMs: number };

export interface BucketState {
  readonly milliTokens: number;
  readonly timestampMs: number;
}

/** Must serialize updates across all processes for each verified guild/user pair.
 * Pass undefined only for a confirmed miss; it starts a full bucket. Preserve
 * depleted state, signal lookup failures, and leave stored state unchanged when
 * no update is returned. */
export interface SharedBucketPort {
  transact(
    guildRef: string,
    userRef: string,
    update: (state: BucketState | undefined) => { state?: BucketState; decision: RateDecision },
  ): Promise<RateDecision>;
}

const unavailable: RateDecision = { ok: false, code: "DEPENDENCY_UNAVAILABLE" };
const ref = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 128 && /^[A-Za-z0-9_-]+$/.test(value);

/** Invoke only for new writes after authorization, receipt and lineage checks. */
export async function consumeOperationToken(
  port: SharedBucketPort,
  clock: () => number,
  guildRef: string,
  userRef: string,
): Promise<RateDecision> {
  try {
    if (!ref(guildRef) || !ref(userRef)) return unavailable;
    const decision = await port.transact(guildRef, userRef, (state) => {
      const now = clock();
      if (!Number.isSafeInteger(now) || now < 0) return { decision: unavailable };
      if (
        state !== undefined &&
        (!Number.isSafeInteger(state.timestampMs) ||
          state.timestampMs < 0 ||
          state.timestampMs > now ||
          !Number.isSafeInteger(state.milliTokens) ||
          state.milliTokens < 0 ||
          state.milliTokens > LIMITS_V1.operationBurst * 1000)
      )
        return { decision: unavailable };
      const elapsed = state ? Math.min(now - state.timestampMs, 2000) : 0;
      const tokens = state
        ? Math.min(
            LIMITS_V1.operationBurst * 1000,
            state.milliTokens + elapsed * LIMITS_V1.operationsPerSecond,
          )
        : LIMITS_V1.operationBurst * 1000;
      if (tokens < 1000)
        return {
          decision: {
            ok: false,
            code: "RATE_LIMITED",
            retryAfterMs: Math.ceil((1000 - tokens) / LIMITS_V1.operationsPerSecond),
          },
        };
      return { state: { milliTokens: tokens - 1000, timestampMs: now }, decision: { ok: true } };
    });
    if (decision?.ok === true) return { ok: true };
    if (
      decision?.ok === false &&
      decision.code === "RATE_LIMITED" &&
      Number.isSafeInteger(decision.retryAfterMs) &&
      decision.retryAfterMs > 0 &&
      decision.retryAfterMs <= 34
    )
      return decision;
    return unavailable;
  } catch {
    return unavailable;
  }
}
