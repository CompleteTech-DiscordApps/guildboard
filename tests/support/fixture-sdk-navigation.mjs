const validLocation = (location) =>
  typeof location === "string" && location.length > 0 && location.length <= 128;

const assertLocation = (location) => {
  if (!validLocation(location)) throw new TypeError("Invalid fixture location");
};

export function createFakeNavigation({ initialLocation = "launch", maxEntries = 32 } = {}) {
  assertLocation(initialLocation);
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 256)
    throw new TypeError("Invalid fixture history limit");

  const entries = [initialLocation];
  const listeners = new Set();
  let index = 0;
  let disposed = false;

  function assertActive() {
    if (disposed) throw new Error("Fixture navigation is disposed");
  }

  function snapshot() {
    return Object.freeze({
      entries: Object.freeze([...entries]),
      index,
      location: entries[index],
    });
  }

  function emitPopstate() {
    const event = Object.freeze({ location: entries[index], index });
    for (const listener of [...listeners]) listener(event);
  }

  function push(location) {
    assertActive();
    assertLocation(location);
    entries.splice(index + 1);
    entries.push(location);
    if (entries.length > maxEntries) entries.shift();
    index = entries.length - 1;
    return entries[index];
  }

  function replace(location) {
    assertActive();
    assertLocation(location);
    entries[index] = location;
    return entries[index];
  }

  function go(delta) {
    assertActive();
    if (!Number.isSafeInteger(delta)) throw new TypeError("Invalid traversal delta");
    const next = index + delta;
    if (next < 0 || next >= entries.length) return false;
    if (next === index) return true;
    index = next;
    emitPopstate();
    return true;
  }

  return Object.freeze({
    snapshot,
    push,
    replace,
    go,
    back() {
      return go(-1);
    },
    forward() {
      return go(1);
    },
    onPopState(listener) {
      assertActive();
      if (typeof listener !== "function") throw new TypeError("Invalid fixture listener");
      listeners.add(listener);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        listeners.delete(listener);
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      listeners.clear();
    },
  });
}
