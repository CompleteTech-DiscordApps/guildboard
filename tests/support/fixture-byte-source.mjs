const MAX_BYTES = 1_048_576;
const MAX_STEPS = 4_096;

function copySteps(steps) {
  if (!Array.isArray(steps)) throw new TypeError("Expected a byte source script");
  const length = steps.length;
  if (length > MAX_STEPS) throw new RangeError("Byte source step limit exceeded");

  const script = [];
  let total = 0;
  for (let index = 0; index < length; index++) {
    const step = Object.getOwnPropertyDescriptor(steps, index)?.value;
    if (step === "pause" || step === "close" || step === "error") {
      if (step !== "pause" && index !== length - 1) {
        throw new TypeError("Terminal byte source step must be last");
      }
      script.push(step);
      continue;
    }

    if (!ArrayBuffer.isView(step)) throw new TypeError("Expected a byte source view");
    const { buffer, byteOffset, byteLength } = step;
    if (!(buffer instanceof ArrayBuffer)) throw new TypeError("Expected a private buffer");
    const bytes = new Uint8Array(buffer, byteOffset, byteLength);
    if (bytes.byteLength === 0) throw new TypeError("Expected a nonempty byte source view");
    total += bytes.byteLength;
    if (total > MAX_BYTES) throw new RangeError("Byte source byte limit exceeded");
    script.push(bytes.slice());
  }
  return script;
}

/**
 * Supply up to 4,096 steps totaling at most 1 MiB. Each synthetic view counts
 * once, even if several pulls drain it. A "pause" waits for releasePendingPull()
 * or reader cancellation. End with "error" or "close", or let the script run
 * out to close on the next pull. The byte counter measures bytes supplied to
 * the stream, including partial BYOB elements.
 */
export function createFixtureByteSource(steps = []) {
  const script = copySteps(steps);
  const state = { pulls: 0, steps: 0, bytes: 0, pending: 0, terminal: undefined };
  let remainder;
  let resume;

  function nextStep() {
    return state.steps < script.length ? script[state.steps++] : "close";
  }

  function releasePendingPull() {
    if (!resume) return false;
    state.pending = 0;
    resume();
    resume = undefined;
    return true;
  }

  function finish(terminal) {
    state.terminal = terminal;
    script.length = 0;
    remainder = undefined;
    releasePendingPull();
  }

  const stream = new ReadableStream({
    type: "bytes",
    async pull(controller) {
      state.pulls++;
      try {
        let step = remainder ?? nextStep();
        while (step === "pause") {
          await new Promise((resolve) => {
            resume = resolve;
            state.pending = 1;
          });
          if (state.terminal) return;
          step = nextStep();
        }

        const request = controller.byobRequest;
        if (step === "error") throw new Error("Scripted byte source failure");
        if (step === "close") {
          controller.close();
          // A pending BYOB read needs a final empty response after close.
          request?.respond(0);
          finish("close");
          return;
        }

        let count = step.byteLength;
        if (request) {
          count = Math.min(count, request.view.byteLength);
          request.view.set(step.subarray(0, count));
          request.respond(count);
          remainder = count < step.byteLength ? step.subarray(count) : undefined;
        } else {
          // enqueue transfers the buffer. Keep any previously read prefix private.
          controller.enqueue(step.byteOffset === 0 ? step : step.slice());
          remainder = undefined;
        }
        state.bytes += count;
      } catch (error) {
        finish("error");
        controller.error(error);
      }
    },
    cancel() {
      finish("cancel");
    },
  });

  return Object.freeze({
    stream,
    releasePendingPull,
    observe: () => Object.freeze({ ...state }),
  });
}
