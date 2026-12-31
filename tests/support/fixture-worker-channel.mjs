/**
 * Create two manually stepped ports for synthetic background-work tests.
 * This deliberately small fixture delivers only through deliverOne(), has a
 * finite queue per receiver, and throws when sending to a closed peer. It does
 * not model browser or worker scheduling and is not a native-port conformance
 * implementation.
 */
export function createFixtureWorkerChannelPair({ maxQueueSize = 16 } = {}) {
  if (!Number.isSafeInteger(maxQueueSize) || maxQueueSize < 1) {
    throw new RangeError('maxQueueSize must be a positive safe integer');
  }

  const port1 = new FixtureWorkerPort(maxQueueSize);
  const port2 = new FixtureWorkerPort(maxQueueSize);
  port1.connect(port2);
  port2.connect(port1);
  return Object.freeze({ port1, port2 });
}

class FixtureWorkerPort {
  #peer;
  #queue = [];
  #started = false;
  #closed = false;
  #onmessage = null;
  #maxQueueSize;

  constructor(maxQueueSize) {
    this.#maxQueueSize = maxQueueSize;
  }

  connect(peer) {
    this.#peer = peer;
  }

  get isClosed() {
    return this.#closed;
  }

  get queuedMessageCount() {
    return this.#queue.length;
  }

  get onmessage() {
    return this.#onmessage;
  }

  set onmessage(handler) {
    if (handler !== null && typeof handler !== 'function') {
      throw new TypeError('onmessage must be a function or null');
    }
    this.#onmessage = handler;
  }

  postMessage(value, transfer = []) {
    if (this.#closed) throw new Error('Cannot post from a closed port');
    if (this.#peer.#closed) throw new Error('Cannot post to a closed peer');
    if (this.#peer.#queue.length >= this.#peer.#maxQueueSize) {
      throw new RangeError('Fixture worker channel queue is full');
    }
    if (!Array.isArray(transfer) || transfer.some((item) => !(item instanceof ArrayBuffer))) {
      throw new TypeError('transfer must contain only ArrayBuffers');
    }

    const snapshot = structuredClone(value, { transfer });
    this.#peer.#queue.push(snapshot);
  }

  start() {
    if (!this.#closed) this.#started = true;
  }

  close() {
    this.#closed = true;
    this.#started = false;
    this.#queue.length = 0;
  }

  deliverOne() {
    if (this.#closed || !this.#started || this.#queue.length === 0) return false;
    const data = this.#queue.shift();
    const handler = this.#onmessage;
    if (handler !== null) {
      handler(Object.freeze({ data, target: this, currentTarget: this }));
    }
    return true;
  }
}
