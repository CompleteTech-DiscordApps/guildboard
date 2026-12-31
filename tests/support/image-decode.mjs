function validDimensions(script) {
  return (
    script !== null &&
    typeof script === "object" &&
    Number.isSafeInteger(script.width) &&
    script.width > 0 &&
    Number.isSafeInteger(script.height) &&
    script.height > 0
  );
}

function abortError() {
  const error = new Error("Image decode was aborted");
  error.name = "AbortError";
  return error;
}

/**
 * Creates an in-memory decoder double. It never creates or stores pixel data.
 * Requests stay pending until complete() is called, so tests control ordering.
 */
export function createImageDecodeDouble(scripts) {
  if (scripts === null || typeof scripts !== "object" || Array.isArray(scripts)) {
    throw new TypeError("Image decode scripts must be a reference map");
  }

  const requests = new Map();
  const openBitmaps = new Set();
  let allocated = 0;
  let closed = 0;

  function makeBitmap(script) {
    let isClosed = false;
    let closeCount = 0;
    const bitmap = Object.freeze({
      width: script.width,
      height: script.height,
      get closed() {
        return isClosed;
      },
      get closeCount() {
        return closeCount;
      },
      close() {
        closeCount++;
        if (!isClosed) {
          isClosed = true;
          openBitmaps.delete(bitmap);
          closed++;
        }
      },
    });
    allocated++;
    openBitmaps.add(bitmap);
    return bitmap;
  }

  function detach(request) {
    if (request.signal && request.abortHandler) {
      request.signal.removeEventListener("abort", request.abortHandler);
      request.abortHandler = undefined;
    }
  }

  function decode(reference, options = undefined) {
    if (typeof reference !== "string" || !Object.hasOwn(scripts, reference)) {
      return Promise.reject(new TypeError("Unexpected image reference"));
    }
    const script = scripts[reference];
    if (!validDimensions(script)) {
      return Promise.reject(new RangeError("Invalid decoded image dimensions"));
    }
    if (
      script.failure !== undefined &&
      (typeof script.failure !== "string" || script.failure.length === 0)
    ) {
      return Promise.reject(new TypeError("Invalid scripted decode failure"));
    }
    if (
      options !== undefined &&
      (typeof options !== "object" || options === null || Array.isArray(options))
    ) {
      return Promise.reject(new TypeError("Invalid image decode options"));
    }
    const signal = options?.signal;
    if (signal !== undefined && typeof signal?.addEventListener !== "function") {
      return Promise.reject(new TypeError("Invalid image decode signal"));
    }
    if (signal?.aborted) {
      return Promise.reject(abortError());
    }

    const id = Object.freeze(Object.create(null));
    return new Promise((resolve, reject) => {
      const request = { id, script, resolve, reject, signal, canceled: false };
      request.abortHandler = () => {
        if (request.canceled || !requests.has(id)) return;
        request.canceled = true;
        detach(request);
        reject(abortError());
      };
      requests.set(id, request);
      signal?.addEventListener("abort", request.abortHandler, { once: true });
      if (signal?.aborted) request.abortHandler();
    });
  }

  function complete(id) {
    const request = requests.get(id);
    if (!request) return false;
    requests.delete(id);
    detach(request);
    if (request.script.failure !== undefined) {
      if (!request.canceled) request.reject(new Error(request.script.failure));
      return true;
    }
    const bitmap = makeBitmap(request.script);
    if (request.canceled) bitmap.close();
    else request.resolve(bitmap);
    return true;
  }

  function closeAll() {
    for (const bitmap of [...openBitmaps]) bitmap.close();
    return closed;
  }

  return Object.freeze({
    decode,
    complete,
    pendingRequestIds: () => [...requests.keys()],
    openBitmapCount: () => openBitmaps.size,
    allocatedBitmapCount: () => allocated,
    closedBitmapCount: () => closed,
    closeAll,
  });
}
