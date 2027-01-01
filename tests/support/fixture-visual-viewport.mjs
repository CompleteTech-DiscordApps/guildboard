const SNAPSHOT_KEYS = ["layoutWidth", "layoutHeight", "width", "height", "scale", "offsetLeft", "offsetTop"];
const EVENT_TYPES = new Set(["scroll", "resize"]);

function validateSnapshot(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new TypeError("Invalid visual viewport snapshot");
  const keys = Object.keys(value).sort();
  const expectedKeys = [...SNAPSHOT_KEYS].sort();
  if (keys.length !== expectedKeys.length || keys.some((key, index) => key !== expectedKeys[index]))
    throw new TypeError("Invalid visual viewport snapshot");

  for (const key of SNAPSHOT_KEYS) {
    if (typeof value[key] !== "number" || !Number.isFinite(value[key]))
      throw new TypeError("Invalid visual viewport snapshot");
  }
  if (
    value.layoutWidth <= 0 ||
    value.layoutHeight <= 0 ||
    value.width <= 0 ||
    value.height <= 0 ||
    value.scale <= 0 ||
    value.offsetLeft < 0 ||
    value.offsetTop < 0
  ) throw new TypeError("Invalid visual viewport snapshot");

  return Object.freeze({
    layoutWidth: value.layoutWidth,
    layoutHeight: value.layoutHeight,
    width: value.width,
    height: value.height,
    scale: value.scale,
    offsetLeft: value.offsetLeft,
    offsetTop: value.offsetTop,
  });
}

function validateOrder(order) {
  if (!Array.isArray(order) || order.some((type) => !EVENT_TYPES.has(type)))
    throw new TypeError("Invalid visual viewport observation order");
  return Object.freeze([...order]);
}

export function createFakeVisualViewport(initialSnapshot) {
  let current = validateSnapshot(initialSnapshot);
  const listeners = new Map([["scroll", new Set()], ["resize", new Set()]]);
  const pending = [];
  let disposed = false;
  let delivering = false;

  function assertActive() {
    if (disposed) throw new Error("Visual viewport fixture is disposed");
  }

  function dispatch(type) {
    const event = Object.freeze({ type, target: visualViewport, currentTarget: visualViewport });
    for (const record of [...listeners.get(type)]) {
      if (!record.active) continue;
      record.listener.call(visualViewport, event);
    }
  }

  function deliver(snapshot, order) {
    if (delivering) throw new Error("Visual viewport dispatch is already in progress");
    current = snapshot;
    delivering = true;
    try {
      for (const type of order) {
        if (disposed) break;
        dispatch(type);
      }
    } finally {
      delivering = false;
    }
  }

  const visualViewport = Object.freeze({
    get width() { return current.width; },
    get height() { return current.height; },
    get scale() { return current.scale; },
    get offsetLeft() { return current.offsetLeft; },
    get offsetTop() { return current.offsetTop; },
    addEventListener(type, listener) {
      assertActive();
      if (!EVENT_TYPES.has(type) || typeof listener !== "function")
        throw new TypeError("Invalid visual viewport listener");
      const set = listeners.get(type);
      const existing = [...set].find((record) => record.listener === listener && record.active);
      if (existing) return existing.remove;
      const record = { listener, active: true, remove: null };
      record.remove = () => {
        if (!record.active) return;
        record.active = false;
        set.delete(record);
      };
      set.add(record);
      return record.remove;
    },
    removeEventListener(type, listener) {
      if (!EVENT_TYPES.has(type)) return;
      for (const record of [...listeners.get(type)]) {
        if (record.listener === listener) record.remove();
      }
    },
  });

  return Object.freeze({
    layout: Object.freeze({
      get width() { return current.layoutWidth; },
      get height() { return current.layoutHeight; },
    }),
    visualViewport,
    snapshot() {
      return Object.freeze({ ...current });
    },
    observe(snapshot, order) {
      assertActive();
      if (delivering) throw new Error("Cannot change visual viewport during dispatch");
      const next = validateSnapshot(snapshot);
      const events = validateOrder(order);
      deliver(next, events);
    },
    queue(snapshot, order) {
      assertActive();
      const next = validateSnapshot(snapshot);
      const events = validateOrder(order);
      pending.push([next, events]);
    },
    flush() {
      if (disposed) return;
      if (delivering) throw new Error("Cannot flush visual viewport during dispatch");
      while (!disposed && pending.length > 0) {
        const [snapshot, order] = pending.shift();
        deliver(snapshot, order);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      pending.length = 0;
      for (const set of listeners.values()) set.clear();
    },
  });
}
