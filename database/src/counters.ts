import { Uint64Error } from "./errors.js";

export const MAX_UINT64 = 18446744073709551615n;

const CANONICAL_UINT64_DECIMAL = /^(?:0|[1-9][0-9]{0,19})$/;

/**
 * Parse a lossless unsigned 64-bit counter from a canonical ASCII decimal string or bigint.
 * JavaScript numbers are rejected because IEEE-754 doubles lose precision above 2^53 - 1.
 */
export function parseUint64(value: unknown, fieldName = "counter"): bigint {
  if (typeof value === "bigint") {
    if (value < 0n || value > MAX_UINT64) {
      throw new Uint64Error("UINT64_RANGE", `${fieldName} is outside unsigned 64-bit range`);
    }
    return value;
  }
  if (typeof value !== "string") {
    throw new Uint64Error(
      "UINT64_TYPE",
      `${fieldName} must be a lossless decimal string or bigint`,
    );
  }
  if (!CANONICAL_UINT64_DECIMAL.test(value)) {
    throw new Uint64Error(
      "UINT64_FORMAT",
      `${fieldName} must be a canonical unsigned ASCII decimal integer`,
    );
  }
  const parsed = BigInt(value);
  if (parsed > MAX_UINT64) {
    throw new Uint64Error("UINT64_OVERFLOW", `${fieldName} exceeds unsigned 64-bit maximum`);
  }
  return parsed;
}

export function formatUint64(value: bigint, fieldName = "counter"): string {
  return parseUint64(value, fieldName).toString(10);
}

/** Checked increment for unsigned 64-bit counters; fails closed at 2^64 - 1 exhaustion. */
export function checkedIncrementUint64(value: bigint, fieldName = "counter"): bigint {
  const current = parseUint64(value, fieldName);
  if (current === MAX_UINT64) {
    throw new Uint64Error("UINT64_EXHAUSTED", `${fieldName} has reached unsigned 64-bit maximum`);
  }
  return current + 1n;
}
