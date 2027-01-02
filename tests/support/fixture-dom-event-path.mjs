const MAX_TARGETS = 256;
const MAX_DEPTH = 128;
const MAX_LISTENERS_PER_TARGET = 256;
const MAX_NAME_LENGTH = 128;

const validName = (value) =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_NAME_LENGTH;

function assertName(value, label) {
  if (!validName(value)) throw new TypeError(`Invalid fixture ${label}`);
}

export function createFixtureDomEventPath({
  maxTargets = 64,
  maxDepth = 32,
  maxListenersPerTarget = 64,
} = {}) {
  if (!Number.isSafeInteger(maxTargets) || maxTargets < 1 || maxTargets > MAX_TARGETS)
    throw new TypeError("Invalid fixture target limit");
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 1 || maxDepth > MAX_DEPTH)
    throw new TypeError("Invalid fixture path limit");
  if (
    !Number.isSafeInteger(maxListenersPerTarget) ||
    maxListenersPerTarget < 1 ||
    maxListenersPerTarget > MAX_LISTENERS_PER_TARGET
  ) {
    throw new TypeError("Invalid fixture listener limit");
  }

  const parents = new Map();
  const listeners = new Map();
  let disposed = false;

  function assertActive() {
    if (disposed) throw new Error("Fixture event path is disposed");
  }

  function assertTarget(target) {
    if (!parents.has(target)) throw new TypeError("Unknown fixture target");
  }

  function buildPath(target) {
    const result = [];
    const seen = new Set();
    let current = target;
    while (current !== null) {
      if (seen.has(current)) throw new TypeError("Cyclic fixture parent tree");
      if (result.length >= maxDepth) throw new RangeError("Fixture event path is too deep");
      seen.add(current);
      result.push(current);
      current = parents.get(current);
    }
    return result;
  }

  function listenerList(target, type, create = false) {
    let byType = listeners.get(target);
    if (!byType && create) {
      byType = new Map();
      listeners.set(target, byType);
    }
    let records = byType?.get(type);
    if (!records && create) {
      records = [];
      byType.set(type, records);
    }
    return records ?? [];
  }

  function invoke(target, type, capture, event) {
    const records = [...listenerList(target, type)];
    for (const record of records) {
      if (!record.active || record.capture !== capture) continue;
      record.listener(event);
      if (event.immediatePropagationStopped) break;
    }
  }

  function atTarget(target, type, event, setPosition) {
    setPosition(target, "target");
    invoke(target, type, true, event);
    if (!event.immediatePropagationStopped) invoke(target, type, false, event);
  }

  function atAncestor(target, type, capture, event, setPosition) {
    setPosition(target, capture ? "capture" : "bubble");
    invoke(target, type, capture, event);
  }

  function createEvent(target, type, { bubbles = false, cancelable = false } = {}) {
    if (typeof bubbles !== "boolean" || typeof cancelable !== "boolean")
      throw new TypeError("Invalid fixture event flags");
    let defaultPrevented = false;
    let currentTarget = null;
    let eventPhase = "none";
    let propagationStopped = false;
    let immediatePropagationStopped = false;
    const event = {
      type,
      target,
      get currentTarget() {
        return currentTarget;
      },
      get eventPhase() {
        return eventPhase;
      },
      bubbles,
      cancelable,
      get defaultPrevented() {
        return defaultPrevented;
      },
      get cancelled() {
        return defaultPrevented;
      },
      get propagationStopped() {
        return propagationStopped;
      },
      get immediatePropagationStopped() {
        return immediatePropagationStopped;
      },
      preventDefault() {
        if (cancelable) defaultPrevented = true;
      },
      stopPropagation() {
        propagationStopped = true;
      },
      stopImmediatePropagation() {
        immediatePropagationStopped = true;
        propagationStopped = true;
      },
    };
    return {
      event: Object.freeze(event),
      setPosition(nextTarget, nextPhase) {
        currentTarget = nextTarget;
        eventPhase = nextPhase;
      },
    };
  }

  function dispatch(target, type, options = {}) {
    assertActive();
    assertTarget(target);
    assertName(type, "event type");
    if (options === null || typeof options !== "object" || Array.isArray(options))
      throw new TypeError("Invalid fixture event options");
    const path = buildPath(target);
    const { event, setPosition } = createEvent(target, type, options);
    let targetReached = true;
    try {
      for (let index = path.length - 1; index > 0; index -= 1) {
        atAncestor(path[index], type, true, event, setPosition);
        if (event.propagationStopped) {
          targetReached = false;
          break;
        }
      }
      if (targetReached) {
        atTarget(target, type, event, setPosition);
        if (event.bubbles && !event.propagationStopped) {
          for (let index = 1; index < path.length; index += 1) {
            atAncestor(path[index], type, false, event, setPosition);
            if (event.propagationStopped) break;
          }
        }
      }
      return event;
    } finally {
      setPosition(null, "none");
    }
  }

  return Object.freeze({
    createTarget(name, parent = null) {
      assertActive();
      assertName(name, "target name");
      if (parents.size >= maxTargets) throw new RangeError("Fixture target limit reached");
      if (parent !== null) assertTarget(parent);
      const target = Object.freeze({ name });
      parents.set(target, parent);
      listeners.set(target, new Map());
      if (buildPath(target).length > maxDepth) {
        parents.delete(target);
        listeners.delete(target);
        throw new RangeError("Fixture event path is too deep");
      }
      return target;
    },
    setParent(target, parent = null) {
      assertActive();
      assertTarget(target);
      if (parent !== null) assertTarget(parent);
      let current = parent;
      let depth = 0;
      while (current !== null) {
        if (current === target) throw new TypeError("Cyclic fixture parent tree");
        if (++depth >= maxDepth) throw new RangeError("Fixture event path is too deep");
        current = parents.get(current);
      }
      const previous = parents.get(target);
      parents.set(target, parent);
      try {
        for (const candidate of parents.keys()) buildPath(candidate);
      } catch (error) {
        parents.set(target, previous);
        throw error;
      }
    },
    on(target, type, listener, { capture = false } = {}) {
      assertActive();
      assertTarget(target);
      assertName(type, "event type");
      if (typeof listener !== "function") throw new TypeError("Invalid fixture event listener");
      if (typeof capture !== "boolean") throw new TypeError("Invalid fixture listener options");
      const records = listenerList(target, type, true);
      let count = 0;
      for (const byType of listeners.get(target).values()) count += byType.length;
      if (count >= maxListenersPerTarget) throw new RangeError("Fixture listener limit reached");
      const record = { listener, capture, active: true };
      records.push(record);
      return () => {
        if (!record.active) return;
        record.active = false;
        const index = records.indexOf(record);
        if (index !== -1) records.splice(index, 1);
      };
    },
    dispatch,
    dispose() {
      if (disposed) return;
      disposed = true;
      parents.clear();
      listeners.clear();
    },
  });
}
