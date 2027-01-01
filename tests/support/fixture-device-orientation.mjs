function validateSnapshot(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new TypeError("Invalid device orientation snapshot");
  const keys = Object.keys(value).sort();
  if (keys.length !== 2 || keys[0] !== "angle" || keys[1] !== "type")
    throw new TypeError("Invalid device orientation snapshot");
  if (typeof value.type !== "string" || value.type.length === 0)
    throw new TypeError("Invalid device orientation snapshot");
  if (typeof value.angle !== "number" || !Number.isFinite(value.angle))
    throw new TypeError("Invalid device orientation snapshot");
  return Object.freeze({ type: value.type, angle: value.angle });
}

export function createFakeDeviceOrientation(initialSnapshot, { clock } = {}) {
  if (
    clock === null ||
    typeof clock !== "object" ||
    typeof clock.setTimeout !== "function" ||
    typeof clock.clearTimeout !== "function"
  ) throw new TypeError("A test clock is required");

  let current = validateSnapshot(initialSnapshot);
  let disposed = false;
  let delivering = false;
  const listeners = new Set();
  const pending = new Set();

  function assertActive() {
    if (disposed) throw new Error("Device orientation fixture is disposed");
  }

  function dispatch() {
    const event = Object.freeze({ type: "change", target: orientation, currentTarget: orientation });
    delivering = true;
    try {
      for (const record of [...listeners]) {
        if (record.active) record.listener.call(orientation, event);
      }
    } finally {
      delivering = false;
    }
  }

  function deliver(snapshot) {
    if (delivering) throw new Error("Device orientation dispatch is already in progress");
    current = snapshot;
    dispatch();
  }

  const orientation = Object.freeze({
    get type() { return current.type; },
    get angle() { return current.angle; },
    addEventListener(type, listener) {
      assertActive();
      if (type !== "change" || typeof listener !== "function")
        throw new TypeError("Invalid device orientation listener");
      const existing = [...listeners].find((record) => record.listener === listener && record.active);
      if (existing) return existing.remove;
      const record = { listener, active: true, remove: null };
      record.remove = () => {
        if (!record.active) return;
        record.active = false;
        listeners.delete(record);
      };
      listeners.add(record);
      return record.remove;
    },
    removeEventListener(type, listener) {
      if (type !== "change") return;
      for (const record of [...listeners]) {
        if (record.listener === listener) record.remove();
      }
    },
  });

  return Object.freeze({
    screen: Object.freeze({ orientation }),
    snapshot() {
      return Object.freeze({ ...current });
    },
    observe(snapshot) {
      assertActive();
      if (delivering) throw new Error("Cannot change device orientation during dispatch");
      deliver(validateSnapshot(snapshot));
    },
    schedule(snapshot, delayMs) {
      assertActive();
      const next = validateSnapshot(snapshot);
      let record;
      const handle = clock.setTimeout(() => {
        if (!record?.active || disposed) return;
        record.active = false;
        pending.delete(record);
        deliver(next);
      }, delayMs);
      record = { handle, active: true };
      pending.add(record);
      return () => {
        if (!record.active) return;
        record.active = false;
        pending.delete(record);
        clock.clearTimeout(handle);
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const record of pending) {
        record.active = false;
        clock.clearTimeout(record.handle);
      }
      pending.clear();
      for (const record of listeners) record.active = false;
      listeners.clear();
    },
  });
}
