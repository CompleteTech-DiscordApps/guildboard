const ALLOWED_FAULTS = new Set([null, "rate_limit", "timeout", "unavailable"]);
const ALLOWED_OPERATIONS = new Set(["exchangeCode", "lookupMember"]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Schedule test-only fake Discord fault transitions against one deterministic clock.
 * Transition times and recorded event times are monotonic milliseconds relative to creation.
 */
export function createDiscordFaultSchedule({ clock, transitions }) {
  if (
    !clock ||
    typeof clock.setTimeout !== "function" ||
    typeof clock.clearTimeout !== "function" ||
    typeof clock.monotonicMs !== "function" ||
    typeof clock.pendingCount !== "function" ||
    !Array.isArray(transitions)
  ) {
    throw new TypeError("Invalid Discord fault schedule");
  }

  const startMs = clock.monotonicMs();
  if (!Number.isSafeInteger(startMs) || startMs < 0) {
    throw new TypeError("Invalid Discord fault schedule");
  }

  // Snapshot and validate every entry before registering any timer. In particular,
  // a malformed tail cannot leave earlier transitions installed on the clock.
  const validated = transitions.map((entry) => {
    if (
      !isRecord(entry) ||
      !entry.authority ||
      typeof entry.authority.setFault !== "function" ||
      !Number.isSafeInteger(entry.atMs) ||
      entry.atMs < 0 ||
      !ALLOWED_FAULTS.has(entry.fault)
    ) {
      throw new TypeError("Invalid Discord fault transition");
    }
    return { authority: entry.authority, atMs: entry.atMs, fault: entry.fault };
  });

  const handles = [];
  const events = [];
  const authorityIds = new Map();
  for (const transition of validated) {
    if (!authorityIds.has(transition.authority)) authorityIds.set(transition.authority, authorityIds.size);
  }
  const authorityId = (authority) => {
    if (!authorityIds.has(authority)) authorityIds.set(authority, authorityIds.size);
    return authorityIds.get(authority);
  };
  let cancelled = false;
  let pending = 0;
  try {
    for (const transition of validated) {
      const owned = { handle: undefined, pending: true };
      pending += 1;
      handles.push(owned);
      owned.handle = clock.setTimeout(() => {
        if (cancelled) return;
        owned.pending = false;
        pending -= 1;
        transition.authority.setFault(transition.fault);
        events.push({
          type: "fault",
          authority: authorityId(transition.authority),
          atMs: clock.monotonicMs() - startMs,
          fault: transition.fault,
        });
      }, transition.atMs);
    }
  } catch (error) {
    for (const owned of handles) {
      if (owned.pending) clock.clearTimeout(owned.handle);
    }
    throw error;
  }

  return Object.freeze({
    run(authority, operation, ...args) {
      if (!authority || !ALLOWED_OPERATIONS.has(operation) || typeof authority[operation] !== "function") {
        throw new TypeError("Invalid scripted Discord operation");
      }
      const event = {
        type: "operation",
        authority: authorityId(authority),
        operation,
        atMs: clock.monotonicMs() - startMs,
      };
      try {
        const value = authority[operation](...args);
        events.push({ ...event, outcome: "ok" });
        return value;
      } catch (error) {
        events.push({ ...event, outcome: "error", code: typeof error?.code === "string" ? error.code : "UNKNOWN" });
        throw error;
      }
    },
    events() {
      return events.map((event) => ({ ...event }));
    },
    cancel() {
      if (cancelled) return 0;
      cancelled = true;
      let removed = 0;
      for (const owned of handles) {
        if (owned.pending) {
          clock.clearTimeout(owned.handle);
          owned.pending = false;
          pending -= 1;
          removed += 1;
        }
      }
      return removed;
    },
    pendingCount() {
      return pending;
    },
  });
}
