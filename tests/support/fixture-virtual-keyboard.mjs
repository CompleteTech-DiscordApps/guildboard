/**
 * Manually supplied focus identities, viewport dimensions, rectangular keyboard
 * bounds and callback order. This is not a browser DOM, VisualViewport, CSS
 * layout, native keyboard or platform behavior emulator.
 */
const MODES = new Set(["overlay", "shrink", "hidden"]);
const DEFAULT_ORDER = Object.freeze(["focus", "viewport", "geometry"]);
const MAX_HISTORY = 256;

function dimension(value, name) {
  if (!Number.isFinite(value) || value < 0) throw new TypeError(`Invalid ${name}`);
  return value;
}

function coordinate(value, name) {
  if (!Number.isFinite(value)) throw new TypeError(`Invalid ${name}`);
  return value;
}

function rectangle(value, name = "rectangle") {
  if (!value || typeof value !== "object") throw new TypeError(`Invalid ${name}`);
  return Object.freeze({
    x: coordinate(value.x, `${name} x`),
    y: coordinate(value.y, `${name} y`),
    width: dimension(value.width, `${name} width`),
    height: dimension(value.height, `${name} height`),
  });
}

function viewport(value) {
  if (!value || typeof value !== "object") throw new TypeError("Invalid viewport");
  return Object.freeze({
    x: coordinate(value.x ?? 0, "viewport x"),
    y: coordinate(value.y ?? 0, "viewport y"),
    width: dimension(value.width, "viewport width"),
    height: dimension(value.height, "viewport height"),
  });
}

function callbackOrder(value) {
  if (!Array.isArray(value) || value.length !== 3 ||
      new Set(value).size !== 3 ||
      value.some((item) => !["focus", "viewport", "geometry"].includes(item))) {
    throw new TypeError("Invalid callback order");
  }
  return [...value];
}

export function createVirtualKeyboardFixture({
  initialViewport = { width: 390, height: 844 },
  maxHistory = 32,
} = {}) {
  if (!Number.isSafeInteger(maxHistory) || maxHistory < 1 || maxHistory > MAX_HISTORY)
    throw new TypeError("Invalid geometry history limit");

  let currentViewport = viewport(initialViewport);
  let currentRectangle = null;
  let currentMode = "hidden";
  let focusedTarget = null;
  let navigationGeneration = 0;
  let sequence = 0;
  let disposed = false;
  const history = [];
  const ownedEvents = new WeakSet();
  const consumedEvents = new WeakSet();
  const listeners = { focus: new Set(), viewport: new Set(), geometry: new Set() };

  function assertActive() {
    if (disposed) throw new Error("Fixture virtual keyboard is disposed");
  }

  function snapshot() {
    return Object.freeze({
      focusedTarget,
      viewport: currentViewport,
      mode: currentMode,
      rectangle: currentRectangle,
      navigationGeneration,
      history: Object.freeze([...history]),
    });
  }

  function emit(kind, value, expectedGeneration) {
    for (const listener of [...listeners[kind]]) {
      if (expectedGeneration !== undefined && expectedGeneration !== navigationGeneration) break;
      listener(value);
    }
  }

  function makeEvent({ mode, rect, viewport: nextViewport, order = DEFAULT_ORDER }) {
    if (!MODES.has(mode)) throw new TypeError("Invalid keyboard mode");
    const nextRectangle = rect === undefined ? currentRectangle
      : rect === null ? null : rectangle(rect, "keyboard rectangle");
    const nextOrder = callbackOrder(order);
    const nextView = viewport(nextViewport ?? currentViewport);
    const event = Object.freeze({
      generation: navigationGeneration,
      sequence: ++sequence,
      mode,
      rectangle: nextRectangle,
      viewport: nextView,
      order: Object.freeze(nextOrder),
    });
    ownedEvents.add(event);
    return event;
  }

  function dispatch(event) {
    assertActive();
    if (!event || typeof event !== "object" || !ownedEvents.has(event) || consumedEvents.has(event))
      return false;
    consumedEvents.add(event);
    if (event.generation !== navigationGeneration) return false;
    currentMode = event.mode;
    currentRectangle = event.rectangle;
    currentViewport = event.viewport;
    const geometry = Object.freeze({
      sequence: event.sequence,
      generation: event.generation,
      mode: event.mode,
      rectangle: event.rectangle,
      viewport: event.viewport,
    });
    history.push(geometry);
    if (history.length > maxHistory) history.shift();
    const values = {
      focus: Object.freeze({ target: focusedTarget, generation: navigationGeneration }),
      viewport: event.viewport,
      geometry,
    };
    for (const kind of event.order) {
      if (event.generation !== navigationGeneration) break;
      emit(kind, values[kind], event.generation);
    }
    return true;
  }

  function subscribe(kind, listener) {
    assertActive();
    if (typeof listener !== "function") throw new TypeError("Invalid fixture listener");
    listeners[kind].add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners[kind].delete(listener);
    };
  }

  function applyObservation({ rectangle: rect, mode, viewport: nextViewport, order }, fallbackMode) {
    return dispatch(makeEvent({
      mode: mode ?? fallbackMode,
      rect,
      viewport: nextViewport,
      order,
    }));
  }

  return Object.freeze({
    snapshot,
    focus(target) {
      assertActive();
      if (target !== null && (typeof target !== "string" || target.length === 0))
        throw new TypeError("Invalid focus target");
      focusedTarget = target;
      emit("focus", Object.freeze({ target, generation: navigationGeneration }));
    },
    blur(target = focusedTarget) {
      assertActive();
      if (target !== null && target !== focusedTarget) return false;
      focusedTarget = null;
      emit("focus", Object.freeze({ target: null, generation: navigationGeneration }));
      return true;
    },
    capture({ mode, rectangle: rect, viewport: nextViewport, order } = {}) {
      assertActive();
      return makeEvent({ mode, rect, viewport: nextViewport, order });
    },
    dispatch,
    open({ rectangle: rect, mode = "overlay", viewport: nextViewport, order } = {}) {
      return applyObservation({ rectangle: rect, mode, viewport: nextViewport, order }, "overlay");
    },
    resize({ rectangle: rect, mode = currentMode, viewport: nextViewport, order } = {}) {
      return applyObservation({ rectangle: rect, mode, viewport: nextViewport, order }, currentMode);
    },
    rotate({ rectangle: rect, mode = currentMode, viewport: nextViewport, order } = {}) {
      return applyObservation({ rectangle: rect, mode, viewport: nextViewport, order }, currentMode);
    },
    dismiss({ viewport: nextViewport, order } = {}) {
      return applyObservation({ mode: "hidden", rectangle: null, viewport: nextViewport, order }, "hidden");
    },
    navigate() {
      assertActive();
      navigationGeneration += 1;
      focusedTarget = null;
      emit("focus", Object.freeze({ target: null, generation: navigationGeneration }));
      return navigationGeneration;
    },
    onFocus(listener) { return subscribe("focus", listener); },
    onViewport(listener) { return subscribe("viewport", listener); },
    onGeometry(listener) { return subscribe("geometry", listener); },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const group of Object.values(listeners)) group.clear();
    },
  });
}
