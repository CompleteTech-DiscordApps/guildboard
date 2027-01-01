import { types } from "node:util";

const DEFAULT_MAX_ACTIVE_SCOPES = 256;
const MAX_ACTIVE_SCOPES = 4096;
const MAX_DEADLINE_MS = 2_147_483_647;
const TREE_OPTION_KEYS = new Set(["maxActiveScopes"]);
const SCOPE_OPTION_KEYS = new Set(["deadlineMs"]);

function readOptions(value, keys, message) {
  if (value === undefined) return Object.create(null);
  if (typeof value !== "object" || value === null || types.isProxy(value)) {
    throw new TypeError(message);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(message);
  const fields = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !keys.has(key)) throw new TypeError(message);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError(message);
    }
    fields[key] = descriptor.value;
  }
  return fields;
}

function readDeadline(options) {
  const fields = readOptions(options, SCOPE_OPTION_KEYS, "Invalid scope options");
  const deadlineMs = fields.deadlineMs;
  if (
    deadlineMs !== undefined &&
    (!Number.isSafeInteger(deadlineMs) || deadlineMs < 0 || deadlineMs > MAX_DEADLINE_MS)
  ) {
    throw new RangeError("Invalid scope deadline");
  }
  return deadlineMs;
}

export function createFixtureAbortTree(clock, options = undefined) {
  if (
    typeof clock !== "object" ||
    clock === null ||
    typeof clock.setTimeout !== "function" ||
    typeof clock.clearTimeout !== "function" ||
    typeof clock.pendingCount !== "function"
  ) {
    throw new TypeError("Invalid test clock");
  }
  const fields = readOptions(options, TREE_OPTION_KEYS, "Invalid abort tree options");
  const maxActiveScopes =
    fields.maxActiveScopes === undefined ? DEFAULT_MAX_ACTIVE_SCOPES : fields.maxActiveScopes;
  if (
    !Number.isSafeInteger(maxActiveScopes) ||
    maxActiveScopes < 1 ||
    maxActiveScopes > MAX_ACTIVE_SCOPES
  ) {
    throw new RangeError("Invalid active scope bound");
  }

  const activeScopes = new Set();
  const attempts = new Set();
  let stopped = false;

  function settle(scope, reason = undefined) {
    if (scope.settled) return false;
    scope.settled = true;
    if (scope.deadlineHandle !== undefined) {
      clock.clearTimeout(scope.deadlineHandle);
      scope.deadlineHandle = undefined;
    }
    if (scope.parent && scope.parentAbortListener) {
      scope.parent.controller.signal.removeEventListener("abort", scope.parentAbortListener);
      scope.parent.children.delete(scope);
      scope.parentAbortListener = undefined;
    } else {
      attempts.delete(scope);
    }
    activeScopes.delete(scope);

    if (reason !== undefined) scope.controller.abort(reason);
    for (const child of [...scope.children]) settle(child, reason);
    scope.children.clear();
    return true;
  }

  function createScope(parent, deadlineMs) {
    if (stopped) throw new Error("Abort tree is shut down");
    if (activeScopes.size >= maxActiveScopes) throw new RangeError("Active scope capacity exceeded");

    const scope = {
      controller: new AbortController(),
      parent,
      children: new Set(),
      deadlineHandle: undefined,
      parentAbortListener: undefined,
      settled: false,
    };
    const api = {
      signal: scope.controller.signal,
      child(childOptions = undefined) {
        if (scope.settled) throw new Error("Scope is settled");
        return createScope(scope, readDeadline(childOptions));
      },
      complete() {
        return settle(scope);
      },
      cancel() {
        return settle(scope, "manual");
      },
    };
    scope.api = Object.freeze(api);
    activeScopes.add(scope);
    if (parent) {
      parent.children.add(scope);
      scope.parentAbortListener = () => settle(scope, parent.controller.signal.reason);
      parent.controller.signal.addEventListener("abort", scope.parentAbortListener, { once: true });
    } else {
      attempts.add(scope);
    }

    try {
      if (deadlineMs !== undefined) {
        scope.deadlineHandle = clock.setTimeout(() => settle(scope, "deadline"), deadlineMs);
      }
    } catch (error) {
      settle(scope);
      throw error;
    }
    return scope.api;
  }

  return Object.freeze({
    startAttempt(attemptOptions = undefined) {
      const deadlineMs = readDeadline(attemptOptions);
      return createScope(undefined, deadlineMs);
    },
    shutdown() {
      if (stopped) return false;
      stopped = true;
      for (const attempt of [...attempts]) settle(attempt, "parent-shutdown");
      return true;
    },
    snapshot() {
      let pendingDeadlines = 0;
      for (const scope of activeScopes) {
        if (scope.deadlineHandle !== undefined) pendingDeadlines += 1;
      }
      return Object.freeze({ activeScopes: activeScopes.size, pendingDeadlines });
    },
  });
}
