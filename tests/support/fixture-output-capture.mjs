const LEVELS = Object.freeze(["log", "info", "warn", "error", "debug"]);
const DEFAULT_MAX_RECORDS = 256;
const DEFAULT_MAX_STRING_LENGTH = 4_096;
const MAX_RECORDS = 65_536;
const MAX_STRING_LENGTH = 1_048_576;
const OPTION_KEYS = new Set(["maxRecords", "maxStringLength", "failOnUnexpectedCall"]);

function readOptions(value) {
  if (value === undefined) return Object.create(null);
  if (typeof value !== "object" || value === null || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError("Invalid capture options");
  }
  const result = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !OPTION_KEYS.has(key)) throw new TypeError("Invalid capture options");
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError("Invalid capture options");
    }
    result[key] = descriptor.value;
  }
  return result;
}

function safeText(value) {
  if (typeof value === "string") return value;
  if (value === null) return "null";
  switch (typeof value) {
    case "undefined": return "undefined";
    case "boolean": return value ? "true" : "false";
    case "number":
      if (Number.isNaN(value)) return "NaN";
      if (value === Infinity) return "Infinity";
      if (value === -Infinity) return "-Infinity";
      return Object.is(value, -0) ? "-0" : String(value);
    case "bigint": return BigInt.prototype.toString.call(value);
    default: return null;
  }
}

function readExpected(expected) {
  if (!Array.isArray(expected)) throw new TypeError("Invalid expected output");
  const entries = [];
  for (let index = 0; index < expected.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(expected, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, "value")) throw new TypeError("Invalid expected output");
    const entry = descriptor.value;
    if (typeof entry !== "object" || entry === null || Object.getPrototypeOf(entry) !== Object.prototype) {
      throw new TypeError("Invalid expected output");
    }
    const levelDescriptor = Object.getOwnPropertyDescriptor(entry, "level");
    const messageDescriptor = Object.getOwnPropertyDescriptor(entry, "message");
    if (!levelDescriptor || !Object.hasOwn(levelDescriptor, "value") || !LEVELS.includes(levelDescriptor.value) ||
        !messageDescriptor || !Object.hasOwn(messageDescriptor, "value") || typeof messageDescriptor.value !== "string") {
      throw new TypeError("Invalid expected output");
    }
    entries.push({ level: levelDescriptor.value, message: messageDescriptor.value });
  }
  return entries;
}

export function createFixtureOutputCapture(options = undefined) {
  const fields = readOptions(options);
  const maxRecords = fields.maxRecords ?? DEFAULT_MAX_RECORDS;
  const maxStringLength = fields.maxStringLength ?? DEFAULT_MAX_STRING_LENGTH;
  const failOnUnexpectedCall = fields.failOnUnexpectedCall ?? false;
  if (!Number.isSafeInteger(maxRecords) || maxRecords < 1 || maxRecords > MAX_RECORDS) {
    throw new RangeError("Invalid record limit");
  }
  if (!Number.isSafeInteger(maxStringLength) || maxStringLength < 1 || maxStringLength > MAX_STRING_LENGTH) {
    throw new RangeError("Invalid string limit");
  }
  if (typeof failOnUnexpectedCall !== "boolean") throw new TypeError("Invalid fail-on-unexpected-call setting");

  const records = [];
  let excessRecords = 0;
  let rejectedArguments = 0;
  let rejectedStrings = 0;
  let unexpectedCalls = 0;
  const output = Object.create(null);
  for (const level of LEVELS) {
    Object.defineProperty(output, level, {
      enumerable: true,
      value: (...args) => {
        if (failOnUnexpectedCall) {
          unexpectedCalls++;
          throw new Error(`Unexpected console call (${level})`);
        }
        if (records.length >= maxRecords) {
          excessRecords++;
          return;
        }
        const pieces = [];
        let messageLength = 0;
        for (const arg of args) {
          const text = safeText(arg);
          if (text === null) {
            rejectedArguments++;
            return;
          }
          messageLength += text.length + (pieces.length === 0 ? 0 : 1);
          if (messageLength > maxStringLength) {
            rejectedStrings++;
            return;
          }
          pieces.push(text);
        }
        const message = pieces.join(" ");
        records.push(Object.freeze({ level, message }));
      },
    });
  }
  const capture = {
    console: Object.freeze(output),
    get records() {
      return Object.freeze([...records]);
    },
    status() {
      return Object.freeze({ acceptedRecords: records.length, excessRecords, rejectedArguments, rejectedStrings, unexpectedCalls });
    },
  };
  return Object.freeze(capture);
}

export function assertFixtureOutput(capture, expected) {
  const safeExpected = readExpected(expected);
  const records = capture?.records;
  if (!Array.isArray(records) || typeof capture.status !== "function") throw new TypeError("Invalid output capture");
  const mismatches = [];
  const count = Math.max(safeExpected.length, records.length);
  for (let index = 0; index < count; index++) {
    const want = safeExpected[index];
    const got = records[index];
    if (!got) mismatches.push(`position ${index}:missing`);
    else if (!want) mismatches.push(`position ${index}:unexpected`);
    else if (got.level !== want.level) mismatches.push(`position ${index}:level`);
    else if (got.message !== want.message) mismatches.push(`position ${index}:message`);
  }
  const state = capture.status();
  if (state.excessRecords) mismatches.push(`records:${state.excessRecords}_excess`);
  if (state.rejectedArguments) mismatches.push(`arguments:${state.rejectedArguments}_rejected`);
  if (state.rejectedStrings) mismatches.push(`strings:${state.rejectedStrings}_oversized`);
  if (state.unexpectedCalls) mismatches.push(`calls:${state.unexpectedCalls}_unexpected`);
  if (mismatches.length) throw new Error(`Captured output mismatch (${mismatches.join(", ")})`);
  return true;
}
