const DEFAULT_FAILURE = "Scripted writable fixture failure";
const MAX_OBSERVATION = Number.MAX_SAFE_INTEGER;

function increment(value, amount = 1) {
  return Math.min(MAX_OBSERVATION, value + amount);
}

function validateOptions(options) {
  if (options === undefined) return { failAtWrite: undefined };
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new TypeError("Invalid writable fixture options");
  }
  const keys = Reflect.ownKeys(options);
  if (keys.some((key) => key !== "failAtWrite")) {
    throw new TypeError("Invalid writable fixture options");
  }
  const descriptor = Object.getOwnPropertyDescriptor(options, "failAtWrite");
  const failAtWrite = descriptor?.value;
  if (
    descriptor && (!descriptor.enumerable || !Object.hasOwn(descriptor, "value"))
  ) {
    throw new TypeError("Invalid writable fixture options");
  }
  if (failAtWrite !== undefined && (!Number.isSafeInteger(failAtWrite) || failAtWrite < 1)) {
    throw new RangeError("failAtWrite must be a positive safe integer");
  }
  return { failAtWrite };
}

function byteLength(chunk) {
  if (chunk instanceof Uint8Array) return chunk.byteLength;
  if (chunk instanceof ArrayBuffer) return chunk.byteLength;
  if (ArrayBuffer.isView(chunk)) return chunk.byteLength;
  throw new TypeError("Writable fixture chunks must be byte buffers");
}

/** Create a paused WritableStream sink whose diagnostics never retain chunks. */
export function createFixtureStreamConsumer(options = undefined) {
  const { failAtWrite } = validateOptions(options);
  const state = {
    writes: 0,
    bytes: 0,
    pending: 0,
    closes: 0,
    aborts: 0,
    failures: 0,
    terminal: undefined,
  };
  let currentWrite;

  function settleTerminal(kind) {
    if (state.terminal === undefined) state.terminal = kind;
  }

  const stream = new WritableStream(
    {
      write(chunk) {
        const size = byteLength(chunk);
        state.writes = increment(state.writes);
        state.bytes = increment(state.bytes, size);
        if (state.writes === failAtWrite) {
          state.failures += 1;
          settleTerminal("failure");
          throw new Error(DEFAULT_FAILURE);
        }
        return new Promise((resolve, reject) => {
          currentWrite = { resolve, reject };
          state.pending = 1;
        });
      },
      close() {
        state.closes += 1;
        settleTerminal("close");
      },
      abort() {
        state.aborts += 1;
        settleTerminal("abort");
        if (currentWrite !== undefined) {
          const pending = currentWrite;
          currentWrite = undefined;
          state.pending = 0;
          pending.reject(new Error("Writable fixture aborted"));
        }
      },
    },
    { highWaterMark: 1 },
  );

  function releasePendingWrite() {
    if (currentWrite === undefined) return false;
    const pending = currentWrite;
    currentWrite = undefined;
    state.pending = 0;
    pending.resolve();
    return true;
  }

  return Object.freeze({
    stream,
    releasePendingWrite,
    observe: () => Object.freeze({ ...state }),
  });
}
