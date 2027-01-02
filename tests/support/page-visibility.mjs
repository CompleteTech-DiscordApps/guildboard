import { types } from "node:util";

const OPTION_KEYS = new Set(["clock", "visibilityState", "connected", "focused"]);
const VISIBILITY_STATES = new Set(["visible", "hidden"]);

function readOptions(value) {
  if (value === undefined) return Object.create(null);
  if (typeof value !== "object" || value === null || types.isProxy(value)) {
    throw new TypeError("Invalid page visibility options");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Invalid page visibility options");
  }
  const result = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      typeof key !== "string" ||
      !OPTION_KEYS.has(key) ||
      !descriptor?.enumerable ||
      !Object.hasOwn(descriptor, "value")
    ) {
      throw new TypeError("Invalid page visibility options");
    }
    result[key] = descriptor.value;
  }
  return result;
}

function transitionEvent(type, persisted) {
  const event = new Event(type);
  Object.defineProperty(event, "persisted", { value: persisted, enumerable: true });
  return event;
}

/** Create an isolated lifecycle target for one simulated browser document. */
export function createPageVisibility(options = undefined) {
  const fields = readOptions(options);
  const clock = fields.clock;
  if (
    !clock ||
    typeof clock.setTimeout !== "function" ||
    typeof clock.clearTimeout !== "function"
  ) {
    throw new TypeError("A test clock is required");
  }
  let visibilityState = fields.visibilityState ?? "visible";
  let connected = fields.connected ?? true;
  let focused = fields.focused ?? true;
  if (!VISIBILITY_STATES.has(visibilityState)) {
    throw new TypeError("Invalid visibility state");
  }
  if (typeof connected !== "boolean" || typeof focused !== "boolean") {
    throw new TypeError("Invalid page visibility options");
  }

  let disposed = false;
  let documentId = 1;
  let cachedDocumentId;
  const scheduled = new Set();
  const target = new EventTarget();

  function snapshot() {
    return Object.freeze({ visibilityState, connected, focused, disposed, documentId });
  }

  function emit(type, persisted = undefined) {
    if (disposed) return;
    target.dispatchEvent(
      persisted === undefined ? new Event(type) : transitionEvent(type, persisted),
    );
  }

  function setVisibility(next) {
    if (!VISIBILITY_STATES.has(next)) throw new TypeError("Invalid visibility state");
    if (disposed || visibilityState === next) return false;
    visibilityState = next;
    emit("visibilitychange");
    return true;
  }

  return Object.freeze({
    get state() {
      return snapshot();
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    setVisibilityState: setVisibility,
    setConnected(next) {
      if (typeof next !== "boolean") throw new TypeError("Invalid connectivity state");
      if (disposed || connected === next) return false;
      connected = next;
      emit("connectivitychange");
      return true;
    },
    setFocused(next) {
      if (typeof next !== "boolean") throw new TypeError("Invalid focus state");
      if (disposed || focused === next) return false;
      focused = next;
      emit("focuschange");
      return true;
    },
    pagehide(persisted) {
      if (typeof persisted !== "boolean") throw new TypeError("persisted must be boolean");
      if (disposed) return false;
      setVisibility("hidden");
      cachedDocumentId = persisted ? documentId : undefined;
      emit("pagehide", persisted);
      return true;
    },
    pageshow(persisted) {
      if (typeof persisted !== "boolean") throw new TypeError("persisted must be boolean");
      if (disposed) return false;
      if (persisted && cachedDocumentId !== undefined) {
        documentId = cachedDocumentId;
      } else {
        documentId += 1;
      }
      cachedDocumentId = undefined;
      setVisibility("visible");
      emit("pageshow", persisted);
      return true;
    },
    schedule(delayMs, callback) {
      if (typeof callback !== "function") throw new TypeError("Callback must be a function");
      if (disposed) return null;
      const scheduledDocumentId = documentId;
      let handle;
      handle = clock.setTimeout(() => {
        scheduled.delete(handle);
        if (!disposed && documentId === scheduledDocumentId) callback(snapshot());
      }, delayMs);
      scheduled.add(handle);
      return handle;
    },
    dispose() {
      if (disposed) return false;
      disposed = true;
      for (const handle of scheduled) clock.clearTimeout(handle);
      scheduled.clear();
      return true;
    },
  });
}
