import { createFakeEmbeddedSdk } from "./discord.mjs";

const EFFECTS = new Set(["ready", "authorization", "viewport"]);
const MAX_HISTORY = 128;

function readLimit(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_HISTORY)
    throw new TypeError("Invalid launch disposal history limit");
  return value;
}

// A content-free lifecycle observer for test consumers. It models Activity
// replacement only; SDK event delivery remains owned by createFakeEmbeddedSdk.
export function createSdkLaunchDisposal({ mount, dispose, historyLimit = 32 } = {}) {
  if (typeof mount !== "function" || typeof dispose !== "function")
    throw new TypeError("Mount and dispose callbacks are required");
  const limit = readLimit(historyLimit);
  const instances = new Map();
  const pending = new Map();
  const history = [];
  let nextId = 0;
  let currentId = null;
  let closed = false;

  function getInstance(instance) {
    if (!instance || instances.get(instance.id) !== instance)
      throw new TypeError("Unknown Activity instance");
    return instance;
  }

  function record(instance, effect) {
    if (!EFFECTS.has(effect)) throw new TypeError("Unknown Activity effect");
    history.push(
      Object.freeze({
        instanceId: instance.id,
        effect,
        stale: currentId !== instance.id || instance.disposed,
      }),
    );
    if (history.length > limit) history.splice(0, history.length - limit);
  }

  function observe(instance, effect, callback) {
    if (!EFFECTS.has(effect) || typeof callback !== "function")
      throw new TypeError("Invalid Activity effect observer");
    return (...args) => {
      record(instance, effect);
      return Reflect.apply(callback, undefined, args);
    };
  }

  function defer(instance, effect, callback) {
    getInstance(instance);
    if (!EFFECTS.has(effect) || typeof callback !== "function")
      throw new TypeError("Invalid pending Activity effect");
    if (instance.disposed) throw new Error("Cannot queue work for a disposed instance");
    const key = `${instance.id}:${effect}`;
    const queue = pending.get(key) ?? [];
    if (queue.length >= limit) throw new RangeError("Too much pending Activity work");
    queue.push(callback);
    pending.set(key, queue);
    return queue.length;
  }

  function release(instance, effect) {
    getInstance(instance);
    if (!EFFECTS.has(effect)) throw new TypeError("Unknown Activity effect");
    const key = `${instance.id}:${effect}`;
    const queue = pending.get(key);
    if (!queue?.length) return undefined;
    const callback = queue.shift();
    if (!queue.length) pending.delete(key);
    return Reflect.apply(callback, undefined, []);
  }

  function cancel(instance, effect) {
    getInstance(instance);
    if (!EFFECTS.has(effect)) throw new TypeError("Unknown Activity effect");
    const key = `${instance.id}:${effect}`;
    const count = pending.get(key)?.length ?? 0;
    pending.delete(key);
    return count;
  }

  function mountNext() {
    if (closed) throw new Error("Launch disposal fixture is closed");
    const instance = {
      id: ++nextId,
      sdk: createFakeEmbeddedSdk(),
      disposed: false,
      observe(effect, callback) {
        return observe(instance, effect, callback);
      },
      defer(effect, callback) {
        return defer(instance, effect, callback);
      },
    };
    instances.set(instance.id, instance);
    currentId = instance.id;
    try {
      mount(instance);
    } catch (error) {
      instance.disposed = true;
      if (currentId === instance.id) currentId = null;
      for (const effect of EFFECTS) pending.delete(`${instance.id}:${effect}`);
      try {
        dispose(instance);
      } catch {
        // Preserve the mount failure as the actionable error.
      }
      throw error;
    }
    return instance;
  }

  function disposeInstance(instance) {
    getInstance(instance);
    if (instance.disposed) return false;
    instance.disposed = true;
    if (currentId === instance.id) currentId = null;
    dispose(instance);
    return true;
  }

  return Object.freeze({
    mount: mountNext,
    dispose: disposeInstance,
    release,
    cancel,
    history() {
      return history.map((entry) => ({ ...entry }));
    },
    pendingCount(instance, effect = undefined) {
      getInstance(instance);
      if (effect !== undefined) {
        if (!EFFECTS.has(effect)) throw new TypeError("Unknown Activity effect");
        return pending.get(`${instance.id}:${effect}`)?.length ?? 0;
      }
      let count = 0;
      for (const [key, queue] of pending) {
        if (key.startsWith(`${instance.id}:`)) count += queue.length;
      }
      return count;
    },
    close() {
      if (closed) return;
      closed = true;
      const errors = [];
      try {
        for (const instance of instances.values()) {
          try {
            disposeInstance(instance);
          } catch (error) {
            errors.push(error);
          }
        }
      } finally {
        pending.clear();
      }
      if (errors.length)
        throw new AggregateError(errors, "One or more Activity instances failed to dispose");
    },
  });
}
