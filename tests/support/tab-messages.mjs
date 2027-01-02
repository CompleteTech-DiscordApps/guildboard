import { types } from "node:util";

const DEFAULT_MAX_PENDING = 1_024;
const MAX_CONFIGURED_PENDING = 65_536;

function clone(value) {
  return structuredClone(value);
}

function validateText(value, label) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
  return value;
}

function readOptions(value) {
  if (value === undefined) return Object.create(null);
  if (typeof value !== "object" || value === null || types.isProxy(value)) {
    throw new TypeError("Invalid tab message options");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Invalid tab message options");
  }
  const allowed = new Set(["maxPending"]);
  const result = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      typeof key !== "string" ||
      !allowed.has(key) ||
      !descriptor?.enumerable ||
      !Object.hasOwn(descriptor, "value")
    ) {
      throw new TypeError("Invalid tab message options");
    }
    result[key] = descriptor.value;
  }
  return result;
}

/**
 * Creates an in-memory BroadcastChannel-style double scoped to an injected
 * environment identity, origin, and channel name. Delivery is driven only by
 * the supplied deterministic test clock.
 */
export function createTestTabMessages(clock, options = undefined) {
  if (
    typeof clock !== "object" ||
    clock === null ||
    typeof clock.setTimeout !== "function" ||
    typeof clock.clearTimeout !== "function"
  ) {
    throw new TypeError("A test clock is required");
  }
  const fields = readOptions(options);
  const maxPending = fields.maxPending ?? DEFAULT_MAX_PENDING;
  if (
    typeof maxPending !== "number" ||
    !Number.isSafeInteger(maxPending) ||
    maxPending < 1 ||
    maxPending > MAX_CONFIGURED_PENDING
  ) {
    throw new RangeError("Invalid pending message bound");
  }

  const channels = new Set();
  const pending = new Set();
  const listenerSets = new WeakMap();

  function pendingCount() {
    return pending.size;
  }

  function closeAll() {
    for (const channel of [...channels]) channel.close();
    return channels.size === 0 && pending.size === 0;
  }

  function createChannel({ environment, origin, name }) {
    if (
      (typeof environment !== "object" || environment === null) &&
      typeof environment !== "function"
    ) {
      throw new TypeError("A simulated environment identity is required");
    }
    validateText(origin, "origin");
    validateText(name, "channel name");

    let closed = false;
    let onmessage = null;
    const listeners = new Set();
    const channel = {
      get onmessage() {
        return onmessage;
      },
      set onmessage(listener) {
        if (listener !== null && typeof listener !== "function") {
          throw new TypeError("Message listener must be a function or null");
        }
        onmessage = listener;
      },
      get closed() {
        return closed;
      },
      postMessage(value) {
        if (closed) throw new Error("Channel is closed");
        // Clone before inspecting recipients so uncloneable values cannot
        // partially enqueue or schedule any delivery.
        const snapshot = clone(value);
        const recipients = [...channels].filter(
          (candidate) =>
            candidate !== channel &&
            !candidate.closed &&
            candidate.environment === environment &&
            candidate.origin === origin &&
            candidate.name === name,
        );
        if (pending.size + recipients.length > maxPending) {
          throw new RangeError("Message queue capacity exceeded");
        }
        const deliveries = recipients.map((recipient) => ({
          recipient,
          data: clone(snapshot),
          timer: undefined,
        }));
        try {
          for (const delivery of deliveries) {
            delivery.timer = clock.setTimeout(() => deliver(delivery), 0);
            pending.add(delivery);
          }
        } catch (error) {
          for (const delivery of deliveries) {
            if (delivery.timer !== undefined) clock.clearTimeout(delivery.timer);
            pending.delete(delivery);
          }
          throw error;
        }
      },
      addEventListener(type, listener) {
        if (type !== "message") return;
        if (typeof listener !== "function") throw new TypeError("Listener must be a function");
        listeners.add(listener);
      },
      removeEventListener(type, listener) {
        if (type === "message") listeners.delete(listener);
      },
      close() {
        if (closed) return;
        closed = true;
        channels.delete(channel);
        for (const delivery of pending) {
          if (delivery.recipient === channel) {
            clock.clearTimeout(delivery.timer);
            pending.delete(delivery);
          }
        }
        listeners.clear();
        onmessage = null;
      },
    };

    listenerSets.set(channel, listeners);
    Object.defineProperties(channel, {
      environment: { value: environment },
      origin: { value: origin },
      name: { value: name },
    });
    channels.add(channel);
    return channel;
  }

  function deliver(delivery) {
    if (!pending.delete(delivery) || delivery.recipient.closed) return;
    const event = Object.freeze({ data: delivery.data });
    const recipient = delivery.recipient;
    const listener = recipient.onmessage;
    if (listener) Reflect.apply(listener, recipient, [event]);
    const listeners = recipientListeners(recipient);
    for (const callback of [...listeners]) {
      if (!listeners.has(callback)) continue;
      Reflect.apply(callback, recipient, [event]);
    }
  }

  function recipientListeners(recipient) {
    return listenerSets.get(recipient) ?? [];
  }

  return Object.freeze({ createChannel, pendingCount, closeAll });
}
