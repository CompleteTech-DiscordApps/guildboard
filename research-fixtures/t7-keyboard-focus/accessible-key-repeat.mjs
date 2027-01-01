const MAX_CONTROLS = 512;
const MAX_ID_LENGTH = 128;
const MAX_KEY_LENGTH = 64;
const MAX_TRACE_LIMIT = 256;

function validId(value, maxLength = MAX_ID_LENGTH) {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength;
}

function normalizeControls(controls) {
  if (!Array.isArray(controls) || controls.length > MAX_CONTROLS) return null;
  const ids = new Set();
  const normalized = [];
  for (const control of controls) {
    if (
      control === null || typeof control !== "object" ||
      !validId(control.id) || typeof control.enabled !== "boolean" || ids.has(control.id)
    ) return null;
    ids.add(control.id);
    normalized.push(Object.freeze({ id: control.id, enabled: control.enabled }));
  }
  return normalized;
}

function isCommand(command) {
  return command !== null && typeof command === "object" && (
    (command.type === "activate") ||
    (command.type === "navigate" && ["next", "previous"].includes(command.direction))
  );
}

/**
 * Create a deterministic keyboard gesture model for already classified commands.
 * It does not register listeners or choose application shortcuts. Consumers apply
 * returned activation actions only while their own authorization remains current.
 *
 * @param {{traceLimit?: number}} options
 * @returns {{observe(event: object): object, getState(): object, getTrace(): object[], getTraceLimit(): number}}
 */
export function createKeyboardGestureDriver({ traceLimit = 32 } = {}) {
  if (!Number.isInteger(traceLimit) || traceLimit < 1 || traceLimit > MAX_TRACE_LIMIT) {
    throw new RangeError(`traceLimit must be an integer from 1 to ${MAX_TRACE_LIMIT}`);
  }

  let contextId = null;
  let focusedId = null;
  let controls = [];
  let composing = false;
  const held = new Map();
  const trace = [];

  function record(result) {
    trace.push(Object.freeze({ ...result }));
    if (trace.length > traceLimit) trace.shift();
    return result;
  }

  function result(status, extra = {}) {
    return { status, focusedId, ...extra };
  }

  function clearFocus() {
    contextId = null;
    focusedId = null;
    controls = [];
  }

  function observe(event) {
    if (event === null || typeof event !== "object") return record(result("ignored", { reason: "invalid-event" }));

    if (event.type === "blur") {
      held.clear();
      composing = false;
      clearFocus();
      return record(result("stopped", { reason: "blur" }));
    }

    if (event.type === "composition") {
      if (typeof event.active !== "boolean") return record(result("ignored", { reason: "invalid-composition" }));
      composing = event.active;
      if (composing) {
        for (const sequence of held.values()) sequence.stopped = true;
      }
      return record(result("observed", { composing }));
    }

    if (event.type === "focus-change") {
      if (!validId(event.contextId)) return record(result("ignored", { reason: "invalid-focus" }));
      // A context switch ends the old interaction even if the new focus is unusable.
      if (contextId !== event.contextId) {
        for (const sequence of held.values()) sequence.stopped = true;
        clearFocus();
      }

      const nextControls = normalizeControls(event.controls);
      if (
        !nextControls ||
        (event.focusedId !== null && !validId(event.focusedId)) ||
        (event.focusedId !== null && !nextControls.some((control) => control.id === event.focusedId))
      ) return record(result("ignored", { reason: "invalid-focus" }));

      contextId = event.contextId;
      focusedId = event.focusedId;
      controls = nextControls;
      return record(result("observed"));
    }

    if (event.type === "keyup") {
      if (!validId(event.key, MAX_KEY_LENGTH)) return record(result("ignored", { reason: "invalid-key" }));
      held.delete(event.key);
      return record(result("released"));
    }

    if (event.type !== "keydown") return record(result("ignored", { reason: "unknown-event" }));
    if (!validId(event.key, MAX_KEY_LENGTH) || typeof event.repeat !== "undefined" && typeof event.repeat !== "boolean") {
      return record(result("ignored", { reason: "invalid-keydown" }));
    }
    if (composing || event.isComposing === true) return record(result("ignored", { reason: "composing" }));

    const existing = held.get(event.key);
    if (event.repeat === true) {
      if (!existing) return record(result("ignored", { reason: "unheld-repeat" }));
      if (existing.stopped) return record(result("ignored", { reason: "sequence-stopped" }));
      if (existing.command.type !== "navigate") return record(result("ignored", { reason: "activation-repeat" }));
      return record(navigate(existing.command));
    }
    if (existing) return record(result("ignored", { reason: existing.stopped ? "sequence-stopped" : "already-held" }));
    if (!isCommand(event.command)) return record(result("ignored", { reason: "unclassified-command" }));

    const sequence = { command: Object.freeze({ ...event.command }), stopped: contextId === null };
    held.set(event.key, sequence);
    if (sequence.stopped) return record(result("ignored", { reason: "no-context" }));
    if (event.command.type === "navigate") return record(navigate(event.command));

    const target = controls.find((control) => control.id === focusedId);
    if (!target || !target.enabled) return record(result("ignored", { reason: "disabled-target" }));
    return record(result("activated", { action: { type: "activate", targetId: target.id } }));
  }

  function navigate(command) {
    const currentIndex = controls.findIndex((control) => control.id === focusedId);
    if (currentIndex === -1) return result("no-move", { reason: "missing-focus" });
    const step = command.direction === "next" ? 1 : -1;
    for (let index = currentIndex + step; index >= 0 && index < controls.length; index += step) {
      if (controls[index].enabled) {
        focusedId = controls[index].id;
        return result("moved");
      }
    }
    return result("no-move", { reason: "no-enabled-target" });
  }

  return Object.freeze({
    observe,
    getState() {
      return Object.freeze({ contextId, focusedId, composing, heldKeys: held.size });
    },
    getTrace() {
      return trace.slice();
    },
    getTraceLimit() {
      return traceLimit;
    },
  });
}
