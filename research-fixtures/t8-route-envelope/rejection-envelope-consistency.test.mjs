import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const contractsUrl = new URL("../../packages/contracts/src/index.ts", import.meta.url);
const contractsPrefix = new URL("../../packages/contracts/src/", import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL?.startsWith(contractsPrefix) &&
      specifier.startsWith("./") &&
      specifier.endsWith(".js")
    ) {
      return nextResolve(`${specifier.slice(0, -3)}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

let contracts;
try {
  contracts = await import(contractsUrl.href);
} finally {
  hooks.deregister();
}

const documentedErrors = [
  ["INVALID_MESSAGE", 400, false],
  ["UNSUPPORTED_VERSION", 400, false],
  ["UNAUTHENTICATED", 401, false],
  ["FORBIDDEN", 403, false],
  ["NOT_FOUND", 404, false],
  ["CONFLICT", 409, false],
  ["POLICY_STALE", 409, false],
  ["LINEAGE_CHANGED", 409, false],
  ["IDEMPOTENCY_CONFLICT", 409, false],
  ["PAYLOAD_TOO_LARGE", 413, false],
  ["RATE_LIMITED", 429, true],
  ["DEPENDENCY_UNAVAILABLE", 503, true],
];

const requestId = "01234567-89ab-cdef-0123-456789abcdef";
const envelope = (code, retryable, errorFields = {}) => ({
  version: 1,
  requestId,
  error: { code, retryable, ...errorFields },
});

test("documented v1 rejection codes map to shared statuses and retry policy", () => {
  for (const [code, status, retryable] of documentedErrors) {
    assert.equal(contracts.ERROR_HTTP_STATUS_V1[code], status, `${code} HTTP status`);
    assert.equal(contracts.isRetryableErrorCode(code), retryable, `${code} retry policy`);
    assert.equal(contracts.validateRejectionV1(envelope(code, retryable)), true, `${code} envelope`);
    assert.equal(contracts.validateRejectionV1(envelope(code, !retryable)), false, `${code} flipped retryable`);
  }
  assert.equal(Object.keys(contracts.ERROR_HTTP_STATUS_V1).length, documentedErrors.length);
});

test("rejection envelope and error objects are closed and require every field", () => {
  const valid = envelope("CONFLICT", false);
  const missingVersion = { ...valid };
  delete missingVersion.version;
  const missingRequestId = { ...valid };
  delete missingRequestId.requestId;
  const missingError = { ...valid };
  delete missingError.error;
  for (const invalid of [
    { ...valid, extra: true },
    missingVersion,
    missingRequestId,
    missingError,
    { ...valid, error: { code: "CONFLICT" } },
    { ...valid, error: { retryable: false } },
    { ...valid, error: { code: "CONFLICT", retryable: false, extra: true } },
    envelope("NOT_A_V1_CODE", false),
  ]) {
    assert.equal(contracts.validateRejectionV1(invalid), false);
  }
});

test("request IDs must use the exact lowercase UUID shape", () => {
  for (const id of [
    "01234567-89AB-cdef-0123-456789abcdef",
    "0123456789abcdef0123456789abcdef",
    "01234567-89ab-cdef-0123-456789abcde",
    "g1234567-89ab-cdef-0123-456789abcdef",
    123,
    null,
  ]) {
    assert.equal(
      contracts.validateRejectionV1({ ...envelope("CONFLICT", false), requestId: id }),
      false,
      `request ID ${String(id)}`,
    );
  }
});

test("shared retryAfterMs is positive safe integer and only applies to RATE_LIMITED", () => {
  assert.equal(
    contracts.validateRejectionV1(envelope("RATE_LIMITED", true, { retryAfterMs: 1 })),
    true,
  );
  for (const retryAfterMs of [0, 1.5, Number.MAX_SAFE_INTEGER + 1, -1, "1", null]) {
    assert.equal(
      contracts.validateRejectionV1(envelope("RATE_LIMITED", true, { retryAfterMs })),
      false,
      `retryAfterMs ${String(retryAfterMs)}`,
    );
  }
  assert.equal(
    contracts.validateRejectionV1(envelope("CONFLICT", false, { retryAfterMs: 1 })),
    false,
  );
  assert.equal(
    contracts.validateRejectionV1(envelope("DEPENDENCY_UNAVAILABLE", true, { retryAfterMs: 1 })),
    false,
  );
});
