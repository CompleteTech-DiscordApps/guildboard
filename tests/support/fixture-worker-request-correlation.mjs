import { createFixtureWorkerChannelPair } from "./fixture-worker-channel.mjs";

const MAX_TIMER_DELAY_MS = 2_147_483_647;

/**
 * A manually stepped request/reply fixture for worker tests. The envelope is
 * local to this module; it is not a product protocol or native Worker model.
 */
export function createFixtureWorkerRequestHarness({
  clock,
  maxOutstanding = 16,
  maxQueueSize = maxOutstanding,
  snapshotLimit = 16,
  timeoutMs = 1_000,
} = {}) {
  if (!clock || typeof clock.setTimeout !== "function" || typeof clock.clearTimeout !== "function") {
    throw new TypeError("A deterministic test clock is required");
  }
  for (const [name, value] of [["maxOutstanding", maxOutstanding], ["maxQueueSize", maxQueueSize], ["snapshotLimit", snapshotLimit]]) {
    if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`${name} must be a positive safe integer`);
  }
  validateDelay(timeoutMs);

  let incarnation = 0;
  let nextRequestId = 0;
  let disposed = false;
  let handler = null;
  let pair;
  const pending = new Map();
  const scheduledReplies = new Set();

  function validateDelay(value) {
    if (!Number.isSafeInteger(value) || value < 0 || value > MAX_TIMER_DELAY_MS) {
      throw new RangeError("Invalid request timeout");
    }
  }

  function settle(entry, outcome) {
    if (!entry.active) return false;
    entry.active = false;
    pending.delete(entry.requestId);
    if (entry.timer !== undefined) clock.clearTimeout(entry.timer);
    if (outcome.ok) entry.resolve(outcome.value);
    else entry.reject(outcome.error);
    return true;
  }

  function makePair() {
    pair = createFixtureWorkerChannelPair({ maxQueueSize });
    pair.port1.onmessage = ({ data }) => {
      if (data.incarnation !== incarnation) return;
      const entry = pending.get(data.requestId);
      if (!entry || entry.incarnation !== data.incarnation) return;
      settle(entry, data.ok
        ? { ok: true, value: data.value }
        : { ok: false, error: data.error instanceof Error ? data.error : new Error(String(data.error)) });
    };
    pair.port1.start();
    pair.port2.onmessage = ({ data }) => {
      if (data.kind !== "request" || data.incarnation !== incarnation) return;
      const context = Object.freeze({
        incarnation: data.incarnation,
        requestId: data.requestId,
        payload: data.payload,
        reply: (value, delay = 0) => sendReply(data.incarnation, data.requestId, true, value, delay),
        fail: (error, delay = 0) => sendReply(data.incarnation, data.requestId, false, error, delay),
      });
      if (handler) {
        try {
          handler(context);
        } catch (error) {
          sendReply(data.incarnation, data.requestId, false, error, 0);
        }
      }
    };
    pair.port2.start();
  }

  function sendReply(replyIncarnation, requestId, ok, value, delay) {
    validateDelay(delay);
    const deliver = () => {
      if (disposed || replyIncarnation !== incarnation) return;
      try {
        pair.port2.postMessage({ kind: "reply", incarnation: replyIncarnation, requestId, ok, value,
          error: ok ? undefined : (value instanceof Error ? value.message : String(value)) });
        pair.port1.deliverOne();
      } catch {
        // Teardown or a full fixture queue makes this late delivery inert.
      }
    };
    if (delay === 0) {
      deliver();
      return undefined;
    }
    let timer;
    timer = clock.setTimeout(() => {
      scheduledReplies.delete(timer);
      deliver();
    }, delay);
    scheduledReplies.add(timer);
    return timer;
  }

  makePair();

  return Object.freeze({
    request(payload, options = undefined) {
      if (disposed) return Promise.reject(new Error("Request harness is disposed"));
      if (pending.size >= maxOutstanding) return Promise.reject(new RangeError("Outstanding request limit reached"));
      let delay = timeoutMs;
      if (options !== undefined) {
        if (typeof options !== "object" || options === null || Object.keys(options).some((key) => key !== "timeoutMs")) {
          return Promise.reject(new TypeError("Invalid request options"));
        }
        if (options.timeoutMs !== undefined) delay = options.timeoutMs;
      }
      try { validateDelay(delay); } catch (error) { return Promise.reject(error); }
      const requestId = ++nextRequestId;
      const currentIncarnation = incarnation;
      let resolve;
      let reject;
      const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
      const entry = { requestId, incarnation: currentIncarnation, resolve, reject, active: true };
      pending.set(requestId, entry);
      try {
        entry.timer = clock.setTimeout(() => settle(entry, { ok: false, error: new Error("Worker request timed out") }), delay);
      } catch (error) {
        settle(entry, { ok: false, error });
        return promise;
      }
      try {
        pair.port1.postMessage({ kind: "request", incarnation: currentIncarnation, requestId, payload });
      } catch (error) {
        settle(entry, { ok: false, error });
      }
      return promise;
    },
    setHandler(nextHandler) {
      if (nextHandler !== null && typeof nextHandler !== "function") throw new TypeError("Handler must be a function or null");
      handler = nextHandler;
    },
    deliverRequest() { return pair.port2.deliverOne(); },
    deliverReply(message) {
      if (!message || typeof message !== "object") throw new TypeError("Invalid reply message");
      if (message.incarnation !== incarnation || !Number.isSafeInteger(message.requestId)) return false;
      return sendReply(message.incarnation, message.requestId, message.ok === true, message.value, message.delay ?? 0) !== false;
    },
    replaceWorker(nextHandler = handler) {
      if (disposed) throw new Error("Request harness is disposed");
      for (const entry of [...pending.values()]) settle(entry, { ok: false, error: new Error("Worker replaced") });
      for (const timer of scheduledReplies) clock.clearTimeout(timer);
      scheduledReplies.clear();
      pair.port1.close();
      pair.port2.close();
      incarnation += 1;
      handler = nextHandler;
      makePair();
      return incarnation;
    },
    snapshot() {
      const ids = [...pending.keys()].slice(0, snapshotLimit);
      return Object.freeze({ incarnation, outstandingCount: pending.size, capacity: maxOutstanding,
        requestIds: Object.freeze(ids) });
    },
    dispose() {
      if (disposed) return false;
      disposed = true;
      for (const entry of [...pending.values()]) settle(entry, { ok: false, error: new Error("Request harness disposed") });
      for (const timer of scheduledReplies) clock.clearTimeout(timer);
      scheduledReplies.clear();
      pair.port1.close();
      pair.port2.close();
      return true;
    },
  });
}
