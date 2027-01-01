const MAX_BYTES = 1_048_576;
const MAX_STEPS = 4_096;

class FixtureByteStream extends ReadableStream {
  getReader(options) {
    const reader = super.getReader(options);
    if (reader instanceof ReadableStreamDefaultReader) {
      // After a multibyte BYOB read the stream can return a queued subview.
      // Keep the consumed prefix out of the default reader's backing buffer.
      const read = reader.read;
      reader.read = async function () {
        const result = await read.call(this);
        if (result.value?.byteOffset) result.value = result.value.slice();
        return result;
      };
    }
    return reader;
  }
}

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
 * the stream, including partial BYOB elements. Use stream.getReader() for
 * default reads with an exact-size backing buffer after a BYOB read.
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

  const stream = new FixtureByteStream({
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
          // A released reader can leave its BYOB request behind. Let the stream
          // deliver a private copy to the current reader without detaching the suffix.
          controller.enqueue(step.slice(0, count));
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
