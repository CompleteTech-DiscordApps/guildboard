const BUTTON_MASK = new Map([[0, 1], [2, 2]]);
const POINTER_TYPES = new Set(["touch", "pen"]);
const ACTIONS = new Set(["down", "move", "up", "cancel"]);

function invalid(message) {
  throw new TypeError(`Invalid pointer trace: ${message}`);
}

function cloneEvent(event) {
  return Object.freeze({ ...event });
}

function validateTrace(trace, clock, activeContacts) {
  if (!Array.isArray(trace)) invalid("events must be an array");
  let previousAt = clock.nowMs();
  const contacts = new Map([...activeContacts].map(([id, value]) => [id, { ...value }]));
  const normalized = [];

  for (const source of trace) {
    if (!source || typeof source !== "object" || Array.isArray(source)) invalid("event must be an object");
    const { at, action, pointerId, targetId, pointerType, button, buttons } = source;
    if (!Number.isSafeInteger(at) || at < previousAt) invalid("event times must be nondecreasing safe integers");
    if (!ACTIONS.has(action)) invalid("unsupported action");
    if (!Number.isSafeInteger(pointerId) || pointerId < 0) invalid("pointerId must be a nonnegative safe integer");
    if (typeof targetId !== "string" || targetId.length === 0 || targetId.length > 128) invalid("targetId is invalid");
    if (!POINTER_TYPES.has(pointerType)) invalid("unsupported pointerType");
    if (!Number.isSafeInteger(buttons) || buttons < 0 || buttons > 3) invalid("buttons mask is invalid");
    if ((source.x !== undefined && !Number.isFinite(source.x)) || (source.y !== undefined && !Number.isFinite(source.y))) invalid("coordinates must be finite numbers");

    const current = contacts.get(pointerId);
    if (action === "down" || action === "up") {
      const bit = BUTTON_MASK.get(button);
      if (bit === undefined || (pointerType === "touch" && button !== 0)) invalid("button is invalid for pointerType");
      if (action === "down") {
        if (buttons === 0 || (buttons & bit) === 0 || (current && current.buttons & bit)) invalid("impossible button down");
        const expected = (current?.buttons ?? 0) | bit;
        if (buttons !== expected || (current && current.pointerType !== pointerType)) invalid("button down does not match active contact");
        contacts.set(pointerId, { pointerType, buttons });
      } else {
        if (!current || current.pointerType !== pointerType || (current.buttons & bit) === 0) invalid("button up without matching down");
        const expected = current.buttons & ~bit;
        if (buttons !== expected) invalid("button up does not match active buttons");
        if (expected === 0) contacts.delete(pointerId);
        else contacts.set(pointerId, { pointerType, buttons });
      }
    } else if (action === "move") {
      if (!current || current.pointerType !== pointerType || button !== -1 || buttons !== current.buttons) invalid("move does not match active contact");
    } else {
      if (!current || current.pointerType !== pointerType || button !== -1 || buttons !== 0) invalid("cancel does not match active contact");
      contacts.delete(pointerId);
    }
    normalized.push(cloneEvent(source));
    previousAt = at;
  }
  return normalized;
}

export function createFixturePointerLockstep({ clock, consumers, maxEntries = 256 } = {}) {
  if (!clock || typeof clock.nowMs !== "function" || typeof clock.advanceTo !== "function") {
    throw new TypeError("A shared deterministic clock is required");
  }
  if (!Array.isArray(consumers) || consumers.length !== 2) throw new TypeError("Exactly two consumers are required");
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 4096) throw new RangeError("Invalid transcript bound");
  const activeConsumers = new Map();
  for (const consumer of consumers) {
    if (!consumer || typeof consumer.id !== "string" || consumer.id.length === 0 || typeof consumer.dispatch !== "function" || activeConsumers.has(consumer.id)) {
      throw new TypeError("Consumers need unique IDs and dispatch functions");
    }
    activeConsumers.set(consumer.id, consumer);
  }

  const activeContacts = new Map();
  const transcript = [];
  let overflow = false;
  let disposed = false;

  function record(entry) {
    if (transcript.length >= maxEntries) {
      overflow = true;
      return;
    }
    transcript.push(Object.freeze(entry));
  }

  function deliver(event) {
    if (event.action === "down") {
      const prior = activeContacts.get(event.pointerId);
      activeContacts.set(event.pointerId, { pointerType: event.pointerType, buttons: event.buttons, targetId: event.targetId });
      if (prior) prior.buttons = event.buttons;
    } else if (event.action === "move" || event.action === "up") {
      const contact = activeContacts.get(event.pointerId);
      contact.buttons = event.buttons;
      contact.targetId = event.targetId;
      if (event.action === "up" && event.buttons === 0) activeContacts.delete(event.pointerId);
    } else {
      activeContacts.delete(event.pointerId);
    }
    for (const consumer of [...activeConsumers.values()]) {
      record({ at: event.at, consumerId: consumer.id, action: event.action, pointerId: event.pointerId, targetId: event.targetId, pointerType: event.pointerType, button: event.button, buttons: event.buttons });
      consumer.dispatch(event);
    }
  }

  return Object.freeze({
    replay(trace) {
      if (disposed) throw new Error("Fixture pointer driver is disposed");
      const events = validateTrace(trace, clock, activeContacts);
      for (const event of events) {
        clock.advanceTo(event.at);
        deliver(event);
      }
      return Object.freeze({ delivered: events.length, now: clock.nowMs() });
    },
    leave(consumerId) {
      if (disposed) return false;
      return activeConsumers.delete(consumerId);
    },
    transcript() {
      return Object.freeze({ entries: Object.freeze([...transcript]), overflow });
    },
    active() {
      return Object.freeze([...activeContacts].map(([pointerId, value]) => Object.freeze({ pointerId, ...value })));
    },
    teardown() {
      if (disposed) return;
      const at = clock.nowMs();
      for (const [pointerId, contact] of [...activeContacts]) {
        deliver(cloneEvent({ at, action: "cancel", pointerId, targetId: contact.targetId, pointerType: contact.pointerType, button: -1, buttons: 0 }));
      }
      disposed = true;
      activeContacts.clear();
      activeConsumers.clear();
    },
  });
}
