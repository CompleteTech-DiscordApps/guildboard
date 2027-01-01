import { createPageFreeze } from "./fixture-page-freeze.mjs";

// Bind each timer port to its own page, even after the driver replaces it.
// Only the driver can suspend, resume or discard the page.
function createContext(page) {
  return Object.freeze({
    get state() {
      return page.state;
    },
    pendingCount: page.pendingCount,
    setTimeout: page.setTimeout,
    clearTimeout: page.clearTimeout,
  });
}

/**
 * One synthetic Activity context at a time, with no history or session model.
 * The driver suspends or discards timers before pagehide. On restoration it
 * emits pageshow while timers are still suspended so the observer can cancel
 * overdue work. This ordering is specific to the fixture.
 */
export function createPageNavigationCache(clock, notify = () => {}) {
  if (typeof clock?.setTimeout !== "function" || typeof clock?.clearTimeout !== "function")
    throw new TypeError("A test clock is required");
  if (typeof notify !== "function") throw new TypeError("Invalid page observer");

  let current;
  let disposed = false;
  let navigating = false;

  function transition(action) {
    if (disposed) throw new Error("Page navigation cache disposed");
    if (navigating) throw new Error("Page navigation already in progress");
    navigating = true;
    try {
      return action();
    } finally {
      navigating = false;
    }
  }

  function requirePage(context, state) {
    if (!current || context !== current.context || current.page.state !== state)
      throw new Error(`Expected the current ${state} page`);
    return current.page;
  }

  function emit(type, persisted) {
    notify(Object.freeze({ type, persisted, context: current.context }));
  }

  return Object.freeze({
    openFresh() {
      return transition(() => {
        if (current?.page.state === "active") throw new Error("Hide the active page first");
        current?.page.discard();
        const page = createPageFreeze(clock);
        const context = createContext(page);
        current = { page, context };
        try {
          emit("pageshow", false);
        } catch (error) {
          // The caller never received the context to clean up its timers.
          page.discard();
          current = undefined;
          throw error;
        }
        return context;
      });
    },

    hide(context, persisted) {
      transition(() => {
        if (typeof persisted !== "boolean")
          throw new TypeError("Expected a boolean persisted flag");
        const page = requirePage(context, "active");
        if (persisted) page.suspend();
        else page.discard();
        emit("pagehide", persisted);
      });
    },

    restore(context) {
      return transition(() => {
        const page = requirePage(context, "suspended");
        emit("pageshow", true);
        page.resume();
        return context;
      });
    },

    dispose() {
      if (disposed) return;
      transition(() => {
        current?.page.discard();
        current = undefined;
        disposed = true;
      });
    },
  });
}
