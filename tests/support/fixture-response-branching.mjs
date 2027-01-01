function invalid(message = "Invalid response branching fixture input") {
  throw new TypeError(message);
}

export class FixtureBufferLimitError extends Error {
  constructor(limit) {
    super(`Response fixture buffer limit reached (${limit} bytes)`);
    this.name = "FixtureBufferLimitError";
  }
}

function copyBytes(value) {
  if (!(value instanceof Uint8Array)) invalid("Response fixture chunks must be Uint8Array values");
  return new Uint8Array(value);
}

/** Create a bounded source that can be explicitly split into preview and consumer readers. */
export function createFixtureResponseBranching({ bufferLimitBytes = 64 * 1024 } = {}) {
  if (!Number.isSafeInteger(bufferLimitBytes) || bufferLimitBytes < 1) {
    invalid("Response fixture buffer limit must be a positive safe integer");
  }

  let branches;
  let sourceState = "open";
  let sourceError;
  let retainedBytes = 0;
  let sourceDisposed = false;

  function assertOpen() {
    if (sourceState !== "open" || sourceDisposed) throw new Error("Response fixture source is not open");
  }

  function maybeDispose() {
    if (branches && branches.preview.terminal && branches.consumer.terminal) sourceDisposed = true;
  }

  function releaseChunk(chunk) {
    chunk.references -= 1;
    if (chunk.references === 0) retainedBytes -= chunk.bytes.byteLength;
  }

  function takeQueued(branch) {
    const chunk = branch.queue.shift();
    if (chunk === undefined) return undefined;
    const delivered = new Uint8Array(chunk.bytes);
    releaseChunk(chunk);
    return delivered;
  }

  function settleEnded(branch) {
    if (branch.queue.length > 0 || branch.terminal) return;
    if (sourceState === "closed") {
      branch.terminal = true;
      for (const resolve of branch.pending.splice(0)) resolve({ value: undefined, done: true });
    } else if (sourceState === "errored" && branch.pending.length > 0) {
      branch.terminal = true;
      branch.errorDelivered = true;
      for (const resolve of branch.pending.splice(0)) resolve(Promise.reject(sourceError));
    }
    maybeDispose();
  }

  function makeReader(name) {
    const branch = { name, queue: [], pending: [], terminal: false };
    return {
      branch,
      reader: Object.freeze({
        read() {
          if (branch.queue.length > 0) {
            const value = takeQueued(branch);
            settleEnded(branch);
            return Promise.resolve({ value, done: false });
          }
          if (branch.errorDelivered) {
            return Promise.resolve({ value: undefined, done: true });
          }
          if (sourceState === "errored") {
            branch.terminal = true;
            branch.errorDelivered = true;
            maybeDispose();
            return Promise.reject(sourceError);
          }
          if (branch.terminal || sourceState === "closed") {
            branch.terminal = true;
            maybeDispose();
            return Promise.resolve({ value: undefined, done: true });
          }
          return new Promise((resolve) => branch.pending.push(resolve));
        },
        cancel() {
          if (branch.terminal) return Promise.resolve();
          branch.terminal = true;
          while (branch.queue.length > 0) releaseChunk(branch.queue.shift());
          for (const resolve of branch.pending.splice(0)) resolve({ value: undefined, done: true });
          maybeDispose();
          return Promise.resolve();
        },
      }),
    };
  }

  function branch() {
    if (branches !== undefined) invalid("Response fixture source can only branch once");
    if (sourceState !== "open" || retainedBytes !== 0) invalid("Response fixture must branch before consumption");
    const preview = makeReader("preview");
    const consumer = makeReader("consumer");
    branches = { preview: preview.branch, consumer: consumer.branch };
    return Object.freeze({ preview: preview.reader, consumer: consumer.reader });
  }

  function enqueue(input) {
    assertOpen();
    if (branches === undefined) invalid("Response fixture must branch before writing bytes");
    const bytes = copyBytes(input);
    if (retainedBytes + bytes.byteLength > bufferLimitBytes) {
      throw new FixtureBufferLimitError(bufferLimitBytes);
    }

    const waiting = [branches.preview, branches.consumer].map((branchState) =>
      !branchState.terminal ? branchState.pending.shift() : undefined,
    );
    const queuedBranches = [branches.preview, branches.consumer].filter(
      (branchState, index) => !branchState.terminal && waiting[index] === undefined,
    );

    if (queuedBranches.length > 0 && bytes.byteLength > 0) {
      const chunk = { bytes, references: queuedBranches.length };
      retainedBytes += bytes.byteLength;
      for (const branchState of queuedBranches) branchState.queue.push(chunk);
    }
    for (let index = 0; index < waiting.length; index += 1) {
      if (waiting[index] !== undefined) {
        waiting[index]({ value: new Uint8Array(bytes), done: false });
      }
    }
  }

  function close() {
    assertOpen();
    sourceState = "closed";
    if (branches) {
      settleEnded(branches.preview);
      settleEnded(branches.consumer);
    }
  }

  function error(reason) {
    assertOpen();
    if (!(reason instanceof Error)) invalid("Response fixture failure must be an Error");
    sourceState = "errored";
    sourceError = reason;
    if (branches) {
      settleEnded(branches.preview);
      settleEnded(branches.consumer);
    }
  }

  function dispose() {
    if (sourceDisposed) return;
    sourceState = "disposed";
    sourceDisposed = true;
    if (!branches) return;
    for (const branchState of [branches.preview, branches.consumer]) {
      branchState.terminal = true;
      while (branchState.queue.length > 0) releaseChunk(branchState.queue.shift());
      for (const resolve of branchState.pending.splice(0)) resolve({ value: undefined, done: true });
    }
  }

  return Object.freeze({
    branch,
    enqueue,
    close,
    error,
    dispose,
    observe() {
      return Object.freeze({
        sourceState,
        sourceDisposed,
        retainedBytes,
        bufferLimitBytes,
        queueSizes: Object.freeze({
          preview: branches?.preview.queue.length ?? 0,
          consumer: branches?.consumer.queue.length ?? 0,
        }),
      });
    },
  });
}
