const DIRECTIONS = Object.freeze(["aToB", "bToA"]);

function checkCapacity(value) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError("capacityBytes must be a positive safe integer");
  }
  return value;
}

function copyBytes(value) {
  if (!(value instanceof Uint8Array)) {
    throw new TypeError("write requires a Uint8Array");
  }
  return new Uint8Array(value);
}

function makeDirection(capacityBytes) {
  return {
    capacityBytes,
    chunks: [],
    queuedBytes: 0,
    deliveredBytes: 0,
    discardedBytes: 0,
    pendingWrites: [],
    pendingReads: [],
    writeClosed: false,
    readClosed: false,
    disconnected: false,
    disconnectError: null,
  };
}

function failure(direction, side) {
  if (direction.disconnected) return direction.disconnectError;
  if (side === "write" && direction.readClosed) return new Error("read side closed");
  return new Error(`${side} side closed`);
}

function settleRead(entry, method, value) {
  if (entry.signal && entry.abort) entry.signal.removeEventListener("abort", entry.abort);
  entry[method](value);
}

function discardDirection(direction, reason) {
  let discarded = direction.queuedBytes;
  direction.chunks.length = 0;
  direction.queuedBytes = 0;
  for (const write of direction.pendingWrites.splice(0)) {
    discarded += write.bytes.byteLength;
    write.reject(reason);
  }
  direction.discardedBytes += discarded;
  return discarded;
}

export function createFixtureDuplexLink({ capacityBytes = 65_536 } = {}) {
  checkCapacity(capacityBytes);
  const directions = {
    aToB: makeDirection(capacityBytes),
    bToA: makeDirection(capacityBytes),
  };

  function flushWrites(direction) {
    while (direction.pendingWrites.length) {
      const next = direction.pendingWrites[0];
      if (direction.readClosed || direction.disconnected) {
        direction.pendingWrites.shift();
        const reason = failure(direction, "write");
        direction.discardedBytes += next.bytes.byteLength;
        next.reject(reason);
        continue;
      }
      if (direction.queuedBytes + next.bytes.byteLength > direction.capacityBytes) break;
      direction.pendingWrites.shift();
      direction.chunks.push(next.bytes);
      direction.queuedBytes += next.bytes.byteLength;
      next.resolve();
    }
  }

  function maybeEndReads(direction) {
    if (!direction.writeClosed || direction.chunks.length || direction.pendingWrites.length) return;
    for (const read of direction.pendingReads.splice(0)) settleRead(read, "resolve", null);
  }

  function closeWrite(direction) {
    if (direction.writeClosed) return;
    direction.writeClosed = true;
    flushWrites(direction);
    maybeEndReads(direction);
  }

  function closeRead(direction) {
    if (direction.readClosed) return;
    direction.readClosed = true;
    const reason = failure(direction, "read");
    for (const read of direction.pendingReads.splice(0)) settleRead(read, "reject", reason);
    discardDirection(direction, reason);
  }

  function read(direction, { signal } = {}) {
    if (direction.readClosed) return Promise.reject(failure(direction, "read"));
    if (direction.disconnected) return Promise.reject(direction.disconnectError);
    if (signal?.aborted) return Promise.reject(signal.reason ?? new Error("read cancelled"));
    if (direction.writeClosed && direction.chunks.length === 0 && direction.pendingWrites.length === 0) {
      return Promise.resolve(null);
    }
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, signal, abort: null };
      if (signal) {
        entry.abort = () => {
          const index = direction.pendingReads.indexOf(entry);
          if (index !== -1) direction.pendingReads.splice(index, 1);
          settleRead(entry, "reject", signal.reason ?? new Error("read cancelled"));
        };
        signal.addEventListener("abort", entry.abort, { once: true });
      }
      direction.pendingReads.push(entry);
      maybeEndReads(direction);
    });
  }

  function write(direction, value) {
    let bytes;
    try {
      bytes = copyBytes(value);
    } catch (error) {
      return Promise.reject(error);
    }
    if (bytes.byteLength > direction.capacityBytes) {
      return Promise.reject(new RangeError("write exceeds capacityBytes"));
    }
    if (direction.writeClosed || direction.readClosed || direction.disconnected) {
      return Promise.reject(failure(direction, "write"));
    }
    if (bytes.byteLength === 0) {
      if (direction.pendingWrites.length) {
        return new Promise((resolve, reject) => {
          direction.pendingWrites.push({ bytes, resolve, reject });
        });
      }
      direction.chunks.push(bytes);
      return Promise.resolve();
    }
    if (direction.pendingWrites.length === 0 && direction.queuedBytes + bytes.byteLength <= direction.capacityBytes) {
      direction.chunks.push(bytes);
      direction.queuedBytes += bytes.byteLength;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      direction.pendingWrites.push({ bytes, resolve, reject });
    });
  }

  function transfer(name, maxBytes = Number.POSITIVE_INFINITY) {
    if (!DIRECTIONS.includes(name)) throw new TypeError("unknown direction");
    if (!(maxBytes === Number.POSITIVE_INFINITY || (Number.isSafeInteger(maxBytes) && maxBytes >= 0))) {
      throw new RangeError("maxBytes must be a non-negative safe integer");
    }
    const direction = directions[name];
    if (direction.disconnected || direction.readClosed || maxBytes === 0) return 0;
    let moved = 0;
    while (direction.pendingReads.length && direction.chunks.length) {
      const readEntry = direction.pendingReads.shift();
      if (readEntry.signal?.aborted) {
        settleRead(readEntry, "reject", readEntry.signal.reason ?? new Error("read cancelled"));
        continue;
      }
      const head = direction.chunks[0];
      if (head.byteLength === 0) {
        direction.chunks.shift();
        settleRead(readEntry, "resolve", new Uint8Array());
        continue;
      }
      const take = Math.min(head.byteLength, maxBytes - moved);
      if (take <= 0) {
        direction.pendingReads.unshift(readEntry);
        break;
      }
      const delivered = head.slice(0, take);
      if (take === head.byteLength) direction.chunks.shift();
      else direction.chunks[0] = head.slice(take);
      direction.queuedBytes -= take;
      direction.deliveredBytes += take;
      moved += take;
      settleRead(readEntry, "resolve", delivered);
      flushWrites(direction);
      if (moved >= maxBytes) break;
    }
    maybeEndReads(direction);
    return moved;
  }

  function disconnect(reason = new Error("link disconnected")) {
    const error = reason instanceof Error ? reason : new Error(String(reason));
    for (const direction of Object.values(directions)) {
      if (direction.disconnected) continue;
      direction.disconnected = true;
      direction.disconnectError = error;
      direction.readClosed = true;
      direction.writeClosed = true;
      for (const readEntry of direction.pendingReads.splice(0)) settleRead(readEntry, "reject", error);
      discardDirection(direction, error);
    }
  }

  function endpoint(incomingName, outgoingName) {
    const incoming = directions[incomingName];
    const outgoing = directions[outgoingName];
    return Object.freeze({
      read: (options) => read(incoming, options),
      write: (bytes) => write(outgoing, bytes),
      closeRead: () => closeRead(incoming),
      closeWrite: () => closeWrite(outgoing),
      close() {
        closeRead(incoming);
        closeWrite(outgoing);
      },
      get isReadClosed() { return incoming.readClosed; },
      get isWriteClosed() { return outgoing.writeClosed; },
    });
  }

  return Object.freeze({
    a: endpoint("bToA", "aToB"),
    b: endpoint("aToB", "bToA"),
    transfer,
    disconnect,
    get stats() {
      return Object.freeze(Object.fromEntries(DIRECTIONS.map((name) => {
        const direction = directions[name];
        return [name, Object.freeze({
          queuedBytes: direction.queuedBytes,
          deliveredBytes: direction.deliveredBytes,
          discardedBytes: direction.discardedBytes,
        })];
      })));
    },
  });
}
