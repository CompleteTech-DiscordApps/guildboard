const BODYLESS_STATUSES = new Set([204, 205, 304]);

export class HttpResponseInterruptedError extends Error {
  constructor() {
    super("Scripted HTTP response interrupted");
    this.name = "HttpResponseInterruptedError";
  }
}

function copyChunk(chunk) {
  if (typeof chunk === "string") return new TextEncoder().encode(chunk);
  if (chunk instanceof Uint8Array) return new Uint8Array(chunk);
  throw new TypeError("HTTP response chunks must be strings or Uint8Array values");
}

/** Build one offline Response and an observation snapshot containing labels and counts only. */
export function createHttpResponse(options = undefined) {
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new TypeError("Invalid scripted HTTP response options");
  }

  const {
    label,
    status = 200,
    headers = undefined,
    chunks = [],
    clock = undefined,
    delayMs = 0,
    interruptAfter = undefined,
  } = options;

  if (typeof label !== "string" || label.length === 0 || label.length > 80) {
    throw new TypeError("HTTP response fixture needs a bounded label");
  }
  if (!Array.isArray(chunks)) throw new TypeError("HTTP response chunks must be an array");
  const bodyChunks = chunks.map(copyChunk);
  if (!Number.isSafeInteger(delayMs) || delayMs < 0) {
    throw new TypeError("HTTP response delay must be a nonnegative safe integer");
  }
  if (delayMs > 0) {
    if (
      typeof clock !== "object" ||
      clock === null ||
      typeof clock.setTimeout !== "function" ||
      typeof clock.clearTimeout !== "function"
    ) {
      throw new TypeError("Delayed HTTP responses need a test clock");
    }
  }
  if (
    interruptAfter !== undefined &&
    (!Number.isSafeInteger(interruptAfter) || interruptAfter < 0 || interruptAfter > bodyChunks.length)
  ) {
    throw new TypeError("Invalid HTTP response interruption point");
  }

  const responseHeaders = new Headers(headers);
  const bodyless = BODYLESS_STATUSES.has(status);
  if (bodyless && (bodyChunks.length > 0 || interruptAfter !== undefined)) {
    throw new TypeError("Bodyless HTTP statuses cannot have scripted body events");
  }

  const state = {
    pulls: 0,
    chunks: 0,
    bytes: 0,
    completions: bodyless ? 1 : 0,
    interruptions: 0,
    cancellations: 0,
    pending: 0,
  };

  if (bodyless) {
    return Object.freeze({
      response: new Response(null, { status, headers: responseHeaders }),
      observe: () => Object.freeze({ label, ...state }),
    });
  }

  let chunkIndex = 0;
  let terminal = false;
  let pendingWait;

  function waitForFragment() {
    if (delayMs === 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      const wait = { handle: undefined, resolve };
      pendingWait = wait;
      state.pending = 1;
      try {
        wait.handle = clock.setTimeout(() => {
          if (pendingWait !== wait) return;
          pendingWait = undefined;
          state.pending = 0;
          resolve(true);
        }, delayMs);
      } catch (error) {
        pendingWait = undefined;
        state.pending = 0;
        throw error;
      }
    });
  }

  function releasePendingWait() {
    const wait = pendingWait;
    if (wait === undefined) return;
    pendingWait = undefined;
    clock.clearTimeout(wait.handle);
    state.pending = 0;
    wait.resolve(false);
  }

  const body = new ReadableStream(
    {
      async pull(controller) {
        state.pulls += 1;
        if (terminal) return;
        const ready = await waitForFragment();
        if (!ready || terminal) return;
        if (interruptAfter === chunkIndex) {
          terminal = true;
          state.interruptions += 1;
          controller.error(new HttpResponseInterruptedError());
          return;
        }
        if (chunkIndex < bodyChunks.length) {
          const chunk = bodyChunks[chunkIndex++];
          state.chunks += 1;
          state.bytes += chunk.byteLength;
          controller.enqueue(new Uint8Array(chunk));
          return;
        }
        terminal = true;
        state.completions += 1;
        controller.close();
      },
      cancel() {
        state.cancellations += 1;
        terminal = true;
        releasePendingWait();
      },
    },
    { highWaterMark: 0 },
  );

  return Object.freeze({
    response: new Response(body, { status, headers: responseHeaders }),
    observe: () => Object.freeze({ label, ...state }),
  });
}
