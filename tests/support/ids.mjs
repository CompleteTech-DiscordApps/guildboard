import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readPlainOptions } from "./clock.mjs";

export const U64_MAX = 18_446_744_073_709_551_615n;
export const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$(?![\s\S])/;
export const DECIMAL_ID_PATTERN = /^[1-9][0-9]{17,18}$(?![\s\S])/;
export const COUNTER_PATTERN = /^(?:0|[1-9][0-9]*)(?![\s\S])/;

const MIN_DECIMAL_ID = 100_000_000_000_000_000n;
const MAX_DECIMAL_ID = 9_223_372_036_854_775_807n;
const DECIMAL_ID_SPAN = MAX_DECIMAL_ID - MIN_DECIMAL_ID + 1n;
const DEFAULT_MAX_ISSUED = 1_000_000;

const ID_SOURCE_OPTION_KEYS = new Set(["seed", "namespace", "maxIssued"]);
const COUNTER_OPTION_KEYS = new Set(["initial", "max"]);

function normalizeSeed(seed) {
  if (typeof seed === "number") {
    if (!Number.isSafeInteger(seed) || seed < 0) {
      throw new RangeError("Invalid ID seed");
    }
    return { value: seed, key: `int:${seed}` };
  }
  if (typeof seed === "string") {
    if (seed.length < 1 || seed.length > 128 || !/^[!-~]+$(?![\s\S])/.test(seed)) {
      throw new RangeError("Invalid ID seed");
    }
    return { value: seed, key: `str:${seed}` };
  }
  throw new RangeError("Invalid ID seed");
}

function validateNamespace(namespace) {
  if (
    typeof namespace !== "string" ||
    namespace.length < 1 ||
    namespace.length > 64 ||
    !/^[A-Za-z0-9]+(?:[._:-][A-Za-z0-9]+)*$(?![\s\S])/.test(namespace)
  ) {
    throw new RangeError("Invalid ID namespace");
  }
  return namespace;
}

function parseU64Bound(value, label) {
  if (typeof value === "bigint") {
    if (value < 0n || value > U64_MAX) {
      throw new RangeError(`Invalid ${label} counter bound`);
    }
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`Invalid ${label} counter bound`);
    }
    return BigInt(value);
  }
  if (typeof value === "string") {
    if (!COUNTER_PATTERN.test(value)) {
      throw new RangeError(`Invalid ${label} counter bound`);
    }
    const parsed = BigInt(value);
    if (parsed > U64_MAX) {
      throw new RangeError(`Invalid ${label} counter bound`);
    }
    return parsed;
  }
  throw new RangeError(`Invalid ${label} counter bound`);
}

export function createTestCounter(options = undefined) {
  const fields = readPlainOptions(options, COUNTER_OPTION_KEYS, "Invalid test counter options");
  const initial = fields.initial === undefined ? 0n : parseU64Bound(fields.initial, "initial");
  const max = fields.max === undefined ? U64_MAX : parseU64Bound(fields.max, "max");
  if (initial > max) {
    throw new RangeError("Counter initial value exceeds max");
  }

  let current = initial;
  let exhausted = false;

  return Object.freeze({
    isExhausted() {
      return exhausted;
    },
    peek() {
      return exhausted ? undefined : String(current);
    },
    next() {
      if (exhausted) {
        throw new RangeError("Counter exhausted");
      }
      const value = String(current);
      if (current === max) {
        exhausted = true;
      } else {
        current += 1n;
      }
      return value;
    },
  });
}

export function createTestIdSource(options = undefined) {
  const fields = readPlainOptions(options, ID_SOURCE_OPTION_KEYS, "Invalid test ID source options");
  const normalizedSeed = normalizeSeed(fields.seed === undefined ? 1 : fields.seed);
  const namespace = validateNamespace(
    fields.namespace === undefined ? "default" : fields.namespace,
  );
  const maxIssued = fields.maxIssued === undefined ? DEFAULT_MAX_ISSUED : fields.maxIssued;
  if (typeof maxIssued !== "number" || !Number.isSafeInteger(maxIssued) || maxIssued < 1) {
    throw new RangeError("Invalid maxIssued bound");
  }

  const prefixTag =
    namespace === "default" &&
    typeof normalizedSeed.value === "number" &&
    normalizedSeed.value <= 999_999_999
      ? String(normalizedSeed.value)
      : `h${createHash("sha256")
          .update(`${normalizedSeed.key}\0${namespace}`)
          .digest("hex")
          .slice(0, 12)}`;

  let issued = 0;

  function allocateSequence() {
    if (issued >= maxIssued) {
      throw new RangeError("ID source exhausted");
    }
    issued += 1;
    return issued;
  }

  function nextUuid() {
    const sequence = allocateSequence();
    const digest = createHash("sha256")
      .update(`guildboard.test-id.uuid.v1\0${normalizedSeed.key}\0${namespace}\0${sequence}`)
      .digest();
    const bytes = Buffer.from(digest.subarray(0, 16));
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const hex = bytes.toString("hex");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  }

  function nextDecimalId() {
    const sequence = allocateSequence();
    const digest = createHash("sha256")
      .update(`guildboard.test-id.decimal.v1\0${normalizedSeed.key}\0${namespace}\0${sequence}`)
      .digest();
    const value = MIN_DECIMAL_ID + (digest.readBigUInt64BE(0) % DECIMAL_ID_SPAN);
    return String(value);
  }

  function nextPrefixed(prefix) {
    if (
      typeof prefix !== "string" ||
      prefix.length < 1 ||
      prefix.length > 48 ||
      !/^[A-Za-z0-9]+(?:[_-][A-Za-z0-9]+)*$(?![\s\S])/.test(prefix)
    ) {
      throw new RangeError("Invalid ID prefix");
    }
    const sequence = allocateSequence();
    return `${prefix}-${prefixTag}-${sequence}`;
  }

  function scope(subNamespace) {
    if (
      typeof subNamespace !== "string" ||
      subNamespace.length < 1 ||
      subNamespace.length > 32 ||
      !/^[A-Za-z0-9]+(?:[_-][A-Za-z0-9]+)*$(?![\s\S])/.test(subNamespace)
    ) {
      throw new RangeError("Invalid ID namespace");
    }
    const childNamespace = `${namespace}:${subNamespace}`;
    if (childNamespace.length > 64) {
      throw new RangeError("Invalid ID namespace");
    }
    return createTestIdSource({
      seed: normalizedSeed.value,
      namespace: childNamespace,
      maxIssued,
    });
  }

  return Object.freeze({
    seed: normalizedSeed.value,
    namespace,
    issuedCount() {
      return issued;
    },
    remainingCount() {
      return maxIssued - issued;
    },
    nextUuid,
    uuid: nextUuid,
    nextDecimalId,
    decimalId: nextDecimalId,
    nextPrefixed,
    scope,
    createCounter(counterOptions = undefined) {
      return createTestCounter(counterOptions);
    },
  });
}
