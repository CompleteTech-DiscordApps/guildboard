import { types } from "node:util";

const CHANGE_LISTENER_TYPES = new Set(["change"]);

function readBooleanRecord(value, message) {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    types.isProxy(value)
  ) {
    throw new TypeError(message);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(message);
  }
  const entries = [];
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") {
      throw new TypeError(message);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError(message);
    }
    if (typeof descriptor.value !== "boolean") {
      throw new TypeError("Media preference results must be booleans");
    }
    entries.push([key, descriptor.value]);
  }
  return entries;
}

function validateListener(listener) {
  if (typeof listener === "function") return;
  if (
    typeof listener === "object" &&
    listener !== null &&
    !types.isProxy(listener) &&
    typeof listener.handleEvent === "function"
  ) {
    return;
  }
  throw new TypeError("Media preference listener must be a function or event listener object");
}

function invokeListener(listener, receiver, event) {
  if (typeof listener === "function") {
    Reflect.apply(listener, receiver, [event]);
  } else {
    Reflect.apply(listener.handleEvent, listener, [event]);
  }
}

/**
 * Creates an isolated, exact-query matchMedia substitute for node:test fixtures.
 *
 * @param {Record<string, boolean>} initialMatches registered query strings and their initial values
 */
export function createMediaPreferences(initialMatches) {
  const initialEntries = readBooleanRecord(initialMatches, "Invalid media preference registrations");
  if (
    initialEntries.length === 0 ||
    initialEntries.some(([query]) => typeof query !== "string" || query.length === 0)
  ) {
    throw new TypeError("At least one non-empty media query must be registered");
  }

  const values = new Map(initialEntries);
  const handlesByQuery = new Map();
  let disposed = false;

  function requireQuery(query) {
    if (typeof query !== "string" || !values.has(query)) {
      throw new RangeError(
        `Unsupported media query: ${typeof query === "string" ? query : "<non-string>"}`,
      );
    }
  }

  function createHandle(query) {
    const listeners = new Set();
    let onchange;
    const handle = {};

    Object.defineProperties(handle, {
      media: { enumerable: true, value: query },
      matches: { enumerable: true, get: () => values.get(query) },
      onchange: {
        enumerable: true,
        get: () => onchange ?? null,
        set: (listener) => {
          if (disposed) return;
          if (listener !== null && listener !== undefined) validateListener(listener);
          onchange = listener ?? undefined;
        },
      },
      addEventListener: {
        enumerable: true,
        value(type, listener) {
          if (
            disposed ||
            !CHANGE_LISTENER_TYPES.has(type) ||
            listener === null ||
            listener === undefined
          ) {
            return;
          }
          validateListener(listener);
          listeners.add(listener);
        },
      },
      removeEventListener: {
        enumerable: true,
        value(type, listener) {
          if (CHANGE_LISTENER_TYPES.has(type)) listeners.delete(listener);
        },
      },
      addListener: {
        enumerable: true,
        value(listener) {
          if (disposed || listener === null || listener === undefined) return;
          validateListener(listener);
          listeners.add(listener);
        },
      },
      removeListener: {
        enumerable: true,
        value(listener) {
          listeners.delete(listener);
        },
      },
      dispatchEvent: {
        enumerable: true,
        value(event) {
          if (!event || event.type !== "change") return true;
          notify(event);
          return !event.defaultPrevented;
        },
      },
    });

    function notify(event) {
      const errors = [];
      const initialOnchange = onchange;
      for (const listener of [...listeners]) {
        if (!listeners.has(listener)) continue;
        try {
          invokeListener(listener, handle, event);
        } catch (error) {
          errors.push(error);
        }
      }
      if (initialOnchange !== undefined && onchange === initialOnchange) {
        try {
          invokeListener(initialOnchange, handle, event);
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length > 0) {
        throw new AggregateError(errors, "Media preference change listener failed");
      }
    }

    return {
      handle: Object.freeze(handle),
      listeners,
      notify,
      clear() {
        listeners.clear();
        onchange = undefined;
      },
    };
  }

  return Object.freeze({
    matchMedia(query) {
      requireQuery(query);
      if (disposed) throw new Error("Media preferences are disposed");
      const existing = handlesByQuery.get(query);
      const entry = createHandle(query);
      handlesByQuery.set(query, [...(existing ?? []), entry]);
      return entry.handle;
    },
    setMatches(changes) {
      if (disposed) throw new Error("Media preferences are disposed");
      const entries = readBooleanRecord(changes, "Invalid media preference update");
      for (const [query] of entries) requireQuery(query);

      const transitions = [];
      for (const [query, matches] of entries) {
        if (values.get(query) !== matches) transitions.push([query, matches]);
      }
      for (const [query, matches] of transitions) values.set(query, matches);

      const errors = [];
      for (const [query, matches] of transitions) {
        const event = Object.freeze({
          type: "change",
          media: query,
          matches,
          target: undefined,
          currentTarget: undefined,
        });
        for (const entry of handlesByQuery.get(query) ?? []) {
          const targetedEvent = Object.freeze({ ...event, target: entry.handle, currentTarget: entry.handle });
          try {
            entry.notify(targetedEvent);
          } catch (error) {
            errors.push(error);
          }
        }
      }
      if (errors.length > 0) {
        throw new AggregateError(errors, "Media preference change notification failed");
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entries of handlesByQuery.values()) {
        for (const entry of entries) {
          entry.clear();
        }
      }
      handlesByQuery.clear();
    },
  });
}
