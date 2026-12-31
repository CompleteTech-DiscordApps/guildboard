const PAUSE_REASONS = new Set(["hover", "focus"]);

function validateDuration(value, name) {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite nonnegative number`);
  }
}

function copyMessage(entry) {
  return {
    id: entry.id,
    text: entry.text,
    actionable: entry.actionable,
    scope: entry.scope,
    remainingMs: entry.remainingMs,
    paused: entry.pauses.size > 0,
  };
}

export function createTimedFeedback({ now, setTimeout: schedule, clearTimeout: cancel, onChange = () => {} }) {
  if (typeof now !== "function" || typeof schedule !== "function" || typeof cancel !== "function") {
    throw new TypeError("A clock and timer functions are required");
  }
  if (typeof onChange !== "function") throw new TypeError("onChange must be a function");

  let currentScope;
  let nextToken = 0;
  const messages = new Map();
  const activePauses = new Set();

  function emit() {
    onChange(list());
  }

  function list() {
    return [...messages.values()].map(copyMessage);
  }

  function stopTimer(entry) {
    entry.token += 1;
    if (entry.timer !== undefined) cancel(entry.timer);
    entry.timer = undefined;
    if (entry.startedAt !== undefined) {
      entry.remainingMs = Math.max(0, entry.deadline - now());
      entry.startedAt = undefined;
      entry.deadline = undefined;
    }
  }

  function expire(entry, token) {
    if (messages.get(entry.id) !== entry || entry.token !== token || entry.pauses.size > 0) return;
    const remaining = entry.deadline - now();
    if (remaining > 0) {
      entry.timer = schedule(() => expire(entry, token), remaining);
      return;
    }
    messages.delete(entry.id);
    entry.timer = undefined;
    entry.startedAt = undefined;
    entry.deadline = undefined;
    emit();
  }

  function startTimer(entry) {
    if (entry.actionable || entry.pauses.size > 0 || !messages.has(entry.id)) return;
    entry.startedAt = now();
    entry.deadline = entry.startedAt + entry.remainingMs;
    const token = ++entry.token;
    entry.timer = schedule(() => expire(entry, token), entry.remainingMs);
  }

  function remove(id) {
    const entry = messages.get(id);
    if (!entry) return false;
    stopTimer(entry);
    messages.delete(id);
    emit();
    return true;
  }

  function add({ id, text, lifetimeMs, actionable = false, scope = currentScope }) {
    if (typeof id !== "string" || id.length === 0) throw new TypeError("Message ID must be a nonempty string");
    if (typeof text !== "string") throw new TypeError("Message text must be a string");
    if (typeof actionable !== "boolean") throw new TypeError("actionable must be a boolean");
    if (scope !== undefined && scope !== null && typeof scope !== "string") {
      throw new TypeError("Message scope must be a string, null, or undefined");
    }
    validateDuration(lifetimeMs, "lifetimeMs");
    if (messages.has(id)) stopTimer(messages.get(id));

    const entry = {
      id, text, actionable, scope: scope ?? null,
      remainingMs: actionable ? Infinity : lifetimeMs,
      pauses: new Set(activePauses),
      token: ++nextToken,
      timer: undefined,
      startedAt: undefined,
      deadline: undefined,
    };
    messages.set(id, entry);
    startTimer(entry);
    emit();
    return copyMessage(entry);
  }

  function setPause(reason, paused) {
    if (!PAUSE_REASONS.has(reason)) throw new TypeError("Pause reason must be hover or focus");
    if (typeof paused !== "boolean") throw new TypeError("paused must be a boolean");
    if (activePauses.has(reason) === paused) return false;
    if (paused) activePauses.add(reason);
    else activePauses.delete(reason);

    for (const entry of messages.values()) {
      if (paused) {
        if (entry.pauses.has(reason)) continue;
        if (entry.pauses.size === 0) stopTimer(entry);
        entry.pauses.add(reason);
      } else {
        entry.pauses.delete(reason);
        if (entry.pauses.size === 0) startTimer(entry);
      }
    }
    emit();
    return true;
  }

  function changeScope(scope) {
    if (scope !== null && typeof scope !== "string") throw new TypeError("Scope must be a string or null");
    currentScope = scope;
    let changed = false;
    for (const entry of [...messages.values()]) {
      if (entry.scope !== null && entry.scope !== scope) {
        stopTimer(entry);
        messages.delete(entry.id);
        changed = true;
      }
    }
    if (changed) emit();
    return changed;
  }

  return { add, remove, setPause, changeScope, list };
}
