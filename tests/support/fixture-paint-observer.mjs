const TYPES = new Set(["mark", "paint"]);
const DEFAULT_MAX_ENTRIES = 256;
const MAX_ENTRIES = 65_536;

function readOptions(value, message) {
  if (value === undefined) return Object.create(null);
  if (typeof value !== "object" || value === null || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError(message);
  }
  const result = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError(message);
    }
    result[key] = descriptor.value;
  }
  return result;
}

function validTime(value, message) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(message);
  }
  return value;
}

export function createFixturePaintObserver(clock, options = undefined) {
  if (!clock || typeof clock.nowMs !== "function" || typeof clock.setTimeout !== "function" || typeof clock.clearTimeout !== "function") {
    throw new TypeError("A test clock is required");
  }
  const fields = readOptions(options, "Invalid fixture paint observer options");
  for (const key of Reflect.ownKeys(fields)) {
    if (key !== "maxEntries") throw new TypeError("Invalid fixture paint observer options");
  }
  const maxEntries = fields.maxEntries === undefined ? DEFAULT_MAX_ENTRIES : fields.maxEntries;
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > MAX_ENTRIES) {
    throw new RangeError("Invalid maxEntries bound");
  }

  let retained = [];
  const deliveredEntries = new Set();
  let dropped = 0;
  let nextSequence = 0;
  let disconnected = false;
  const subscriptions = new Set();
  const deliveryTimers = new Set();
  const pendingEntries = new Map();

  function addRetained(entry) {
    retained.push(entry);
    if (retained.length > maxEntries) {
      deliveredEntries.delete(retained.shift());
      dropped += 1;
    }
  }

  function schedule(subscription, delayMs) {
    if (subscription.disconnected || subscription.timer !== undefined) return;
    subscription.timer = clock.setTimeout(() => {
      subscription.timer = undefined;
      if (subscription.disconnected || subscription.queue.length === 0) return;
      const records = subscription.queue.splice(0);
      subscription.callback(Object.freeze(records));
    }, delayMs);
  }

  function record(type, name, startTime, deliveryTime) {
    if (disconnected) throw new Error("Fixture paint observer is disconnected");
    if (typeof name !== "string" || name.length === 0) throw new TypeError("Entry name must be non-empty");
    validTime(startTime, "Invalid start time");
    validTime(deliveryTime, "Invalid delivery time");
    const now = clock.nowMs();
    if (deliveryTime < now) throw new RangeError("Delivery time cannot be in the past");
    const entry = Object.freeze({
      entryType: type,
      name,
      startTime,
      deliveryTime,
      sequence: ++nextSequence,
    });
    const timer = clock.setTimeout(() => {
      deliveryTimers.delete(timer);
      pendingEntries.delete(timer);
      if (disconnected) return;
      if (retained.includes(entry)) deliveredEntries.add(entry);
      for (const subscription of subscriptions) {
        if (!subscription.disconnected && subscription.type === type) {
          subscription.queue.push(entry);
          schedule(subscription, 0);
        }
      }
    }, deliveryTime - now);
    addRetained(entry);
    deliveryTimers.add(timer);
    pendingEntries.set(timer, entry);
    return entry;
  }

  function disconnectSubscription(subscription) {
    if (subscription.disconnected) return;
    subscription.disconnected = true;
    subscriptions.delete(subscription);
    subscription.queue.length = 0;
    if (subscription.timer !== undefined) {
      clock.clearTimeout(subscription.timer);
      subscription.timer = undefined;
    }
  }

  return Object.freeze({
    mark(name, startTime, deliveryTime) {
      return record("mark", name, startTime, deliveryTime);
    },
    paint(name, startTime, deliveryTime) {
      return record("paint", name, startTime, deliveryTime);
    },
    subscribe(type, callback, options = undefined) {
      if (disconnected) throw new Error("Fixture paint observer is disconnected");
      if (!TYPES.has(type)) throw new TypeError("Unsupported entry type");
      if (typeof callback !== "function") throw new TypeError("Callback must be a function");
      const config = readOptions(options, "Invalid subscription options");
      for (const key of Reflect.ownKeys(config)) {
        if (key !== "buffered") throw new TypeError("Invalid subscription options");
      }
      if (config.buffered !== undefined && typeof config.buffered !== "boolean") {
        throw new TypeError("Invalid subscription options");
      }
      const subscription = { type, callback, queue: [], disconnected: false, timer: undefined };
      subscriptions.add(subscription);
      if (config.buffered) {
        subscription.queue.push(...retained.filter((entry) => entry.entryType === type && deliveredEntries.has(entry)));
        if (subscription.queue.length > 0) schedule(subscription, 0);
      }
      return Object.freeze({
        takeRecords() {
          return Object.freeze(subscription.queue.splice(0));
        },
        disconnect() {
          disconnectSubscription(subscription);
        },
      });
    },
    clearEntries() {
      retained = [];
      deliveredEntries.clear();
    },
    drain() {
      const entries = [...pendingEntries.values()];
      for (const timer of deliveryTimers) clock.clearTimeout(timer);
      deliveryTimers.clear();
      pendingEntries.clear();
      return Object.freeze(entries);
    },
    getEntries() {
      return Object.freeze([...retained]);
    },
    getDroppedCount() {
      return dropped;
    },
    disconnect() {
      if (disconnected) return;
      disconnected = true;
      for (const timer of deliveryTimers) clock.clearTimeout(timer);
      deliveryTimers.clear();
      pendingEntries.clear();
      for (const subscription of [...subscriptions]) disconnectSubscription(subscription);
    },
  });
}
