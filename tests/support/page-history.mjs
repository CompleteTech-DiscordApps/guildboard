const DEFAULT_ORIGIN = "https://guildboard.test";

function readOptions(options) {
  if (options === undefined) return {};
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Invalid page history options");
  }
  const allowed = new Set(["origin", "initialLocation", "initialState", "maxEntries"]);
  for (const key of Reflect.ownKeys(options)) {
    if (typeof key !== "string" || !allowed.has(key)) {
      throw new TypeError("Invalid page history options");
    }
  }
  return options;
}

function resolveOrigin(value) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError("Invalid page history origin");
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new TypeError("Invalid page history origin");
  }
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    throw new TypeError("Invalid page history origin");
  }
  return parsed.origin;
}

function copyState(state) {
  try {
    return structuredClone(state);
  } catch {
    throw new TypeError("Page history state must be structured-cloneable");
  }
}

export function createPageHistory(rawOptions = undefined) {
  const options = readOptions(rawOptions);
  const origin = resolveOrigin(options.origin ?? DEFAULT_ORIGIN);
  const maxEntries = options.maxEntries ?? 32;
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 256) {
    throw new TypeError("Invalid page history limit");
  }

  function resolveLocation(location) {
    if (typeof location !== "string" || location.length === 0 || location.length > 2048) {
      throw new TypeError("Invalid page history location");
    }
    let parsed;
    try {
      parsed = new URL(location, `${origin}/`);
    } catch {
      throw new TypeError("Invalid page history location");
    }
    if (parsed.origin !== origin || parsed.username !== "" || parsed.password !== "") {
      throw new TypeError("Page history location must be same-origin");
    }
    return parsed.href;
  }

  const entries = [
    {
      location: resolveLocation(options.initialLocation ?? "/"),
      state: copyState(options.initialState ?? null),
    },
  ];
  const listeners = new Set();
  let index = 0;
  let disposed = false;

  function active() {
    if (disposed) throw new Error("Page history is disposed");
  }

  function snapshot(entry, entryIndex) {
    return {
      location: entry.location,
      state: copyState(entry.state),
      index: entryIndex,
    };
  }

  function reportTraversal() {
    for (const listener of [...listeners]) {
      if (listeners.has(listener)) {
        listener(Object.freeze({ ...snapshot(entries[index], index), completed: true }));
      }
    }
  }

  function write(state, location, replace) {
    active();
    const nextLocation = resolveLocation(location);
    const nextState = copyState(state);
    if (replace) {
      entries[index] = { location: nextLocation, state: nextState };
    } else {
      entries.splice(index + 1);
      entries.push({ location: nextLocation, state: nextState });
      if (entries.length > maxEntries) entries.shift();
      index = entries.length - 1;
    }
    return nextLocation;
  }

  function go(delta) {
    if (disposed) return false;
    if (!Number.isSafeInteger(delta)) throw new TypeError("Invalid page history traversal");
    const next = index + delta;
    if (delta === 0 || next < 0 || next >= entries.length) return false;
    index = next;
    reportTraversal();
    return true;
  }

  return Object.freeze({
    get current() {
      return { ...snapshot(entries[index], index), length: entries.length };
    },
    get entries() {
      return entries.map((entry, entryIndex) => snapshot(entry, entryIndex));
    },
    pushState(state, location) {
      return write(state, location, false);
    },
    replaceState(state, location) {
      return write(state, location, true);
    },
    go,
    back() {
      return go(-1);
    },
    forward() {
      return go(1);
    },
    onTraversal(listener) {
      active();
      if (typeof listener !== "function") throw new TypeError("Invalid page history listener");
      listeners.add(listener);
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        listeners.delete(listener);
      };
    },
    dispose() {
      disposed = true;
      listeners.clear();
    },
  });
}
