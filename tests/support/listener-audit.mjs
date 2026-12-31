/**
 * Wrap an EventTarget for fixture assertions about listener lifetime.
 * The target remains responsible for dispatch and listener ordering; this
 * helper only records registrations and invocation counts.
 */
export function createListenerAudit(target = new EventTarget()) {
  if (
    target === null ||
    (typeof target !== "object" && typeof target !== "function") ||
    typeof target.addEventListener !== "function" ||
    typeof target.removeEventListener !== "function" ||
    typeof target.dispatchEvent !== "function"
  ) {
    throw new TypeError("Expected an EventTarget");
  }

  const nativeAdd = target.addEventListener.bind(target);
  const nativeRemove = target.removeEventListener.bind(target);
  const nativeDispatch = target.dispatchEvent.bind(target);
  // type -> original listener -> capture -> registration
  const registrations = new Map();
  const calls = new Map();

  function typeMap(type, create = false) {
    let listeners = registrations.get(type);
    if (!listeners && create) {
      listeners = new Map();
      registrations.set(type, listeners);
    }
    return listeners;
  }

  function find(type, listener, capture) {
    return typeMap(type)?.get(listener)?.get(capture);
  }

  function forget(registration) {
    const listeners = typeMap(registration.type);
    const captures = listeners?.get(registration.listener);
    if (captures?.get(registration.capture) !== registration) return;
    captures.delete(registration.capture);
    if (captures.size === 0) listeners.delete(registration.listener);
    if (listeners.size === 0) registrations.delete(registration.type);
    if (registration.signal && registration.abortHandler) {
      registration.signal.removeEventListener("abort", registration.abortHandler);
    }
  }

  function readOptions(options) {
    if (options === undefined || options === null || typeof options === "boolean") {
      return { capture: Boolean(options), once: false, passive: false, signal: undefined };
    }
    if (typeof options !== "object" && typeof options !== "function") {
      return { capture: Boolean(options), once: false, passive: false, signal: undefined };
    }
    return {
      capture: Boolean(options.capture),
      once: Boolean(options.once),
      passive: Boolean(options.passive),
      signal: options.signal,
    };
  }

  function addEventListener(typeInput, listener, options) {
    // EventTarget's Web IDL conversion rejects Symbols and normalizes other
    // values to strings. Convert once so bookkeeping and native dispatch agree.
    const type = `${typeInput}`;
    const parsed = readOptions(options);
    if (listener === null || listener === undefined) {
      nativeAdd(type, listener, parsed);
      return;
    }

    const prior = find(type, listener, parsed.capture);
    if (prior) {
      nativeAdd(type, prior.wrapper, parsed);
      return;
    }

    const registration = {
      type,
      listener,
      capture: parsed.capture,
      once: parsed.once,
      signal: parsed.signal,
      abortHandler: undefined,
      wrapper: undefined,
    };
    registration.wrapper = function auditedListener(event) {
      if (registration.once) forget(registration);
      calls.set(type, (calls.get(type) ?? 0) + 1);
      if (typeof listener === "function") {
        return Reflect.apply(listener, this, [event]);
      }
      const handleEvent = listener.handleEvent;
      if (typeof handleEvent === "function") {
        return Reflect.apply(handleEvent, listener, [event]);
      }
      return undefined;
    };

    nativeAdd(type, registration.wrapper, parsed);
    // The native call validates callback/options and silently ignores a
    // pre-aborted signal. Do not invent a tracked entry for that no-op.
    if (parsed.signal?.aborted) return;
    const captures = typeMap(type, true).get(listener) ?? new Map();
    captures.set(parsed.capture, registration);
    typeMap(type).set(listener, captures);
    if (parsed.signal) {
      registration.abortHandler = () => forget(registration);
      parsed.signal.addEventListener("abort", registration.abortHandler, { once: true });
      // Abort can race with bookkeeping only through user supplied signal-like
      // objects; native EventTarget requires an actual AbortSignal.
      if (parsed.signal.aborted) forget(registration);
    }
  }

  function removeEventListener(typeInput, listener, options) {
    const type = `${typeInput}`;
    const capture =
      options === undefined || options === null
        ? false
        : typeof options === "object" || typeof options === "function"
          ? Boolean(options.capture)
          : Boolean(options);
    if (listener === null || listener === undefined) {
      nativeRemove(type, listener, capture);
      return;
    }
    const registration = find(type, listener, capture);
    if (!registration) return;
    nativeRemove(type, registration.wrapper, capture);
    forget(registration);
  }

  function inventory() {
    const byType = Object.create(null);
    for (const [type, listeners] of registrations) {
      let capture = 0;
      let bubble = 0;
      for (const captures of listeners.values()) {
        for (const registration of captures.values()) {
          if (registration.capture) capture++;
          else bubble++;
        }
      }
      byType[type] = Object.freeze({
        registrations: capture + bubble,
        capture,
        bubble,
        calls: calls.get(type) ?? 0,
      });
    }
    for (const [type, count] of calls) {
      if (!Object.hasOwn(byType, type)) {
        byType[type] = Object.freeze({ registrations: 0, capture: 0, bubble: 0, calls: count });
      }
    }
    return Object.freeze(byType);
  }

  return Object.freeze({
    target,
    addEventListener,
    removeEventListener,
    dispatchEvent: (event) => nativeDispatch(event),
    inventory,
  });
}
