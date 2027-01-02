const maxCssDimension = 16_384;
const minDevicePixelRatio = 0.1;
const maxDevicePixelRatio = 8;
const readingKeys = new Set(["cssWidth", "cssHeight", "devicePixelRatio"]);

function invalid() {
  throw new TypeError("Invalid media resolution fixture input");
}

function requireRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid();
  return value;
}

function validateReading(key, value) {
  if (typeof value !== "number" || !Number.isFinite(value)) invalid();
  if (key === "devicePixelRatio") {
    if (value < minDevicePixelRatio || value > maxDevicePixelRatio) invalid();
  } else if (value <= 0 || value > maxCssDimension) {
    invalid();
  }
  return value;
}

function copyReadings(value, partial = false) {
  const record = requireRecord(value);
  const result = {};
  for (const key of Object.keys(record)) {
    if (!readingKeys.has(key)) invalid();
    result[key] = validateReading(key, record[key]);
  }
  if (!partial && [...readingKeys].some((key) => !Object.hasOwn(result, key))) invalid();
  return result;
}

function parseResolutionQuery(query) {
  if (typeof query !== "string" || query.length > 64) invalid();
  const match = /^\(\s*resolution\s*:\s*((?:\d+(?:\.\d*)?|\.\d+))dppx\s*\)$/.exec(query);
  if (!match) invalid();
  const ratio = Number(match[1]);
  if (!Number.isFinite(ratio) || ratio < minDevicePixelRatio || ratio > maxDevicePixelRatio)
    invalid();
  return { media: `(resolution: ${match[1]}dppx)`, ratio };
}

export function createFixtureMediaResolution(initialReadings) {
  const readings = copyReadings(initialReadings);
  const queryLists = new Set();
  const queuedEvents = [];
  let disposed = false;
  let dispatching = false;

  function assertActive() {
    if (disposed) throw new Error("Media resolution fixture is disposed");
  }

  function drainEvents() {
    if (dispatching || disposed) return;
    dispatching = true;
    let firstError;
    try {
      while (queuedEvents.length > 0 && !disposed) {
        const { list, event } = queuedEvents.shift();
        for (const listener of [...list.listeners]) {
          if (disposed) break;
          if (!list.listeners.has(listener)) continue;
          try {
            listener(event);
          } catch (error) {
            firstError ??= error;
          }
        }
        if (!disposed && list.onchange) {
          try {
            list.onchange(event);
          } catch (error) {
            firstError ??= error;
          }
        }
      }
    } finally {
      dispatching = false;
      if (disposed) queuedEvents.length = 0;
    }
    if (firstError) throw firstError;
  }

  function matchMedia(query) {
    assertActive();
    const { media, ratio } = parseResolutionQuery(query);
    const listeners = new Set();
    let onchange = null;
    const list = {
      media,
      listeners,
      ratio,
      get onchange() {
        return onchange;
      },
      set onchange(listener) {
        if (listener !== null && typeof listener !== "function") invalid();
        onchange = listener;
      },
      get matches() {
        return readings.devicePixelRatio === ratio;
      },
      addEventListener(type, listener) {
        assertActive();
        if (type !== "change" || typeof listener !== "function") invalid();
        listeners.add(listener);
      },
      removeEventListener(type, listener) {
        if (type !== "change") invalid();
        listeners.delete(listener);
      },
    };
    queryLists.add(list);
    return Object.freeze(list);
  }

  function setReadings(patch) {
    assertActive();
    const nextReadings = copyReadings(patch, true);
    const previousMatches = new Map([...queryLists].map((list) => [list, list.matches]));
    Object.assign(readings, nextReadings);
    for (const list of queryLists) {
      if (previousMatches.get(list) === list.matches) continue;
      queuedEvents.push({
        list,
        event: Object.freeze({ type: "change", media: list.media, matches: list.matches }),
      });
    }
    drainEvents();
  }

  return Object.freeze({
    get cssWidth() {
      return readings.cssWidth;
    },
    get cssHeight() {
      return readings.cssHeight;
    },
    get devicePixelRatio() {
      return readings.devicePixelRatio;
    },
    setReadings,
    matchMedia,
    dispose() {
      if (disposed) return;
      disposed = true;
      queuedEvents.length = 0;
      for (const list of queryLists) {
        list.listeners.clear();
        list.onchange = null;
      }
      queryLists.clear();
    },
  });
}
