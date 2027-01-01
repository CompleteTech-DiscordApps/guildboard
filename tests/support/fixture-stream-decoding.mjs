const DEFAULT_LIMITS = Object.freeze({
  maxInputBytes: 1_048_576,
  maxChunks: 4_096,
  maxSplits: 4_095,
  maxRuns: 4_096,
});

function plainRecord(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function fields(value, allowed, label) {
  if (!plainRecord(value)) throw new TypeError(`Invalid ${label}`);
  const result = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !allowed.includes(key)) throw new TypeError(`Invalid ${label}`);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError(`Invalid ${label}`);
    }
    result[key] = descriptor.value;
  }
  return result;
}

function positiveLimit(value, label, allowZero = false) {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) {
    throw new RangeError(`Invalid ${label}`);
  }
  return value;
}

function copyInput(input, maxInputBytes) {
  let view;
  if (input instanceof ArrayBuffer) view = new Uint8Array(input);
  else if (ArrayBuffer.isView(input)) {
    view = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  } else throw new TypeError("Input must be a byte buffer");
  if (view.byteLength > maxInputBytes) throw new RangeError("Input work limit exceeded");
  return view.slice();
}

function readLimits(value = DEFAULT_LIMITS) {
  const supplied = fields(value, Object.keys(DEFAULT_LIMITS), "work limits");
  const limits = Object.create(null);
  for (const [name, fallback] of Object.entries(DEFAULT_LIMITS)) {
    limits[name] = positiveLimit(supplied[name] ?? fallback, name);
  }
  return limits;
}

function readDecoderOptions(value = undefined) {
  const options = fields(value ?? {}, ["fatal", "ignoreBOM"], "decoder options");
  for (const name of ["fatal", "ignoreBOM"]) {
    if (options[name] !== undefined && typeof options[name] !== "boolean") {
      throw new TypeError("Invalid decoder options");
    }
  }
  return { fatal: options.fatal ?? false, ignoreBOM: options.ignoreBOM ?? false };
}

function readCuts(value, byteLength, maxSplits) {
  if (!Array.isArray(value)) throw new TypeError("cuts must be an array");
  if (value.length > maxSplits) throw new RangeError("Partition work limit exceeded");
  let previous = 0;
  const cuts = [];
  for (const cut of value) {
    if (!Number.isSafeInteger(cut) || cut <= previous || cut >= byteLength) {
      throw new RangeError("Invalid cut schedule");
    }
    cuts.push(cut);
    previous = cut;
  }
  return cuts;
}

function chunkRanges(byteLength, cuts, emptyChunks, maxChunks) {
  positiveLimit(emptyChunks, "emptyChunks", true);
  const boundaries = [0, ...cuts, byteLength];
  const count = cuts.length + 1;
  if (count * (emptyChunks + 1) > maxChunks) throw new RangeError("Chunk work limit exceeded");
  const chunks = [];
  for (let index = 0; index < count; index += 1) {
    for (let empty = 0; empty < emptyChunks; empty += 1) chunks.push([boundaries[index], boundaries[index]]);
    chunks.push([boundaries[index], boundaries[index + 1]]);
  }
  return chunks;
}

/** Return the aggregate individual-boundary schedules for one input length. */
export function fixtureStreamSchedules(byteLength, options = undefined) {
  positiveLimit(byteLength, "byteLength", true);
  const supplied = fields(options ?? {}, ["maxSplits", "maxRuns", "maxChunks", "emptyChunks"], "schedule options");
  const limits = readLimits({
    maxSplits: supplied.maxSplits ?? DEFAULT_LIMITS.maxSplits,
    maxRuns: supplied.maxRuns ?? DEFAULT_LIMITS.maxRuns,
    maxChunks: supplied.maxChunks ?? DEFAULT_LIMITS.maxChunks,
    maxInputBytes: DEFAULT_LIMITS.maxInputBytes,
  });
  const emptyChunks = positiveLimit(supplied.emptyChunks ?? 0, "emptyChunks", true);
  const splitCount = Math.max(0, byteLength - 1);
  const runCount = splitCount + 1;
  if (splitCount > limits.maxSplits || runCount > limits.maxRuns) {
    throw new RangeError("Partition work limit exceeded");
  }
  const schedules = [{ cuts: Object.freeze([]), emptyChunks }];
  for (let cut = 1; cut < byteLength; cut += 1) {
    schedules.push({ cuts: Object.freeze([cut]), emptyChunks });
  }
  for (const schedule of schedules) {
    chunkRanges(byteLength, schedule.cuts, schedule.emptyChunks, limits.maxChunks);
  }
  return Object.freeze(schedules.map((schedule) => Object.freeze(schedule)));
}

/** Decode one synthetic byte input under a caller-controlled partition schedule. */
export async function runFixtureStreamDecoding(input, consume, options = undefined) {
  if (typeof consume !== "function") throw new TypeError("consume must be a function");
  const supplied = fields(options ?? {}, ["cuts", "emptyChunks", "terminal", "decoderOptions", "limits"], "run options");
  const limits = readLimits(supplied.limits);
  const bytes = copyInput(input, limits.maxInputBytes);
  const cuts = readCuts(supplied.cuts ?? [], bytes.byteLength, limits.maxSplits);
  const emptyChunks = positiveLimit(supplied.emptyChunks ?? 0, "emptyChunks", true);
  const chunks = chunkRanges(bytes.byteLength, cuts, emptyChunks, limits.maxChunks);
  const terminal = supplied.terminal ?? "flush";
  if (!["flush", "abort", "error"].includes(terminal)) throw new TypeError("Invalid terminal outcome");
  const decoderOptions = readDecoderOptions(supplied.decoderOptions);
  const decoder = new TextDecoder("utf-8", decoderOptions);
  let bytesConsumed = 0;
  let chunksFed = 0;
  let textChunks = 0;
  let outcome = "completed";
  let terminalOutcome = terminal;

  async function deliver(text) {
    if (text.length === 0) return true;
    textChunks += 1;
    try {
      const decision = await consume(text, Object.freeze({ sequence: textChunks }));
      if (decision === false) {
        outcome = "aborted";
        terminalOutcome = "abort";
        return false;
      }
      return true;
    } catch {
      outcome = "callback-error";
      terminalOutcome = "error";
      return false;
    }
  }

  for (const [start, end] of chunks) {
    chunksFed += 1;
    bytesConsumed += end - start;
    try {
      const text = decoder.decode(bytes.subarray(start, end), { stream: true });
      if (!(await deliver(text))) break;
    } catch {
      outcome = "decoder-error";
      terminalOutcome = "error";
      break;
    }
  }

  if (outcome === "completed") {
    if (terminal === "flush") {
      try {
        const tail = decoder.decode();
        await deliver(tail);
      } catch {
        outcome = "decoder-error";
        terminalOutcome = "error";
      }
    } else if (terminal === "abort") {
      outcome = "aborted";
    } else {
      outcome = "errored";
    }
  }

  return Object.freeze({ bytesConsumed, chunksFed, textChunks, outcome, terminal: terminalOutcome });
}

export const fixtureStreamDecodingLimits = DEFAULT_LIMITS;
