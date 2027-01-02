function sliceIndex(value, size, fallback) {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (Number.isNaN(number) || number === 0) return 0;
  if (number === Infinity) return size;
  if (number === -Infinity) return 0;
  const integer = Math.trunc(number);
  return integer < 0 ? Math.max(size + integer, 0) : Math.min(integer, size);
}

function abortError() {
  return new DOMException("The range read was aborted", "AbortError");
}

function makeGate() {
  let resolveStarted;
  let resolveRelease;
  let released = false;
  const started = new Promise((resolve) => {
    resolveStarted = resolve;
  });
  const releasedPromise = new Promise((resolve) => {
    resolveRelease = resolve;
  });
  return {
    started,
    releasedPromise,
    start() {
      resolveStarted();
    },
    release() {
      if (released) return;
      released = true;
      resolveRelease();
    },
  };
}

/** Creates immutable in-memory slices with deterministic per-read controls. */
export function createFixtureFileSliceReader(input) {
  if (!(input instanceof Uint8Array)) throw new TypeError("Expected a Uint8Array");

  const sourceBytes = Uint8Array.from(input);
  const gates = new Map();
  const failures = new Map();
  let readCount = 0;
  let bytesReturned = 0;

  function createSlice(start, end) {
    const from = sliceIndex(start, sourceBytes.length, 0);
    const to = Math.max(from, sliceIndex(end, sourceBytes.length, sourceBytes.length));

    return Object.freeze({
      byteLength: to - from,
      slice(relativeStart, relativeEnd) {
        const nestedStart = sliceIndex(relativeStart, to - from, 0);
        const nestedEnd = Math.max(
          nestedStart,
          sliceIndex(relativeEnd, to - from, to - from),
        );
        return createSlice(from + nestedStart, from + nestedEnd);
      },
      async read(options = undefined) {
        const signal = options?.signal;
        if (signal !== undefined && !(signal instanceof AbortSignal)) {
          throw new TypeError("Expected an AbortSignal");
        }
        if (signal?.aborted) throw abortError();

        const ordinal = ++readCount;
        const gate = gates.get(ordinal);
        if (gate) {
          gate.start();
          if (signal) {
            await new Promise((resolve, reject) => {
              const onAbort = () => reject(abortError());
              signal.addEventListener("abort", onAbort, { once: true });
              gate.releasedPromise.then(resolve, reject).finally(() => {
                signal.removeEventListener("abort", onAbort);
              });
            });
          } else {
            await gate.releasedPromise;
          }
        }
        if (signal?.aborted) throw abortError();
        if (failures.has(ordinal)) throw failures.get(ordinal);

        const result = sourceBytes.slice(from, to);
        if (signal?.aborted) throw abortError();
        bytesReturned += result.byteLength;
        return result;
      },
    });
  }

  return Object.freeze({
    byteLength: sourceBytes.length,
    get bytesReturned() {
      return bytesReturned;
    },
    slice(start, end) {
      return createSlice(start, end);
    },
    failRead(ordinal, error) {
      if (!Number.isSafeInteger(ordinal) || ordinal < 1) {
        throw new RangeError("Read ordinal must be a positive safe integer");
      }
      failures.set(ordinal, error);
    },
    deferRead(ordinal) {
      if (!Number.isSafeInteger(ordinal) || ordinal < 1) {
        throw new RangeError("Read ordinal must be a positive safe integer");
      }
      if (gates.has(ordinal)) throw new RangeError("Read already has a delay");
      const gate = makeGate();
      gates.set(ordinal, gate);
      return Object.freeze({ started: gate.started, release: gate.release });
    },
  });
}
