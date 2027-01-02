const DEFAULT_LIMITS = Object.freeze({ owners: 32, resources: 64, queued: 128 });
const MAX_NAME_LENGTH = 96;

function validateName(value, kind) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_NAME_LENGTH ||
    value.trim() !== value
  ) {
    throw new TypeError(`Invalid ${kind}`);
  }
  return value;
}

function validateLimit(value, fallback, name) {
  const limit = value ?? fallback;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10_000) {
    throw new RangeError(`Invalid ${name} limit`);
  }
  return limit;
}

function abortError() {
  const error = new Error("Lock acquisition cancelled");
  error.name = "AbortError";
  return error;
}

/** A deterministic, instance-scoped model of transaction lock waits. */
export function createSqlLockWaitFixture(options = {}) {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Invalid fixture options");
  }
  const limits = {
    owners: validateLimit(options.maxOwners, DEFAULT_LIMITS.owners, "owner"),
    resources: validateLimit(options.maxResources, DEFAULT_LIMITS.resources, "resource"),
    queued: validateLimit(options.maxQueued, DEFAULT_LIMITS.queued, "queued work"),
  };
  const owners = new Set();
  const resources = new Map();
  const held = new Map();
  const waiters = new Set();
  let closed = false;
  let nextToken = 1;

  function ensureOpen() {
    if (closed) throw new Error("Fixture is closed");
  }

  function registerOwner(owner) {
    ensureOpen();
    validateName(owner, "owner");
    if (!owners.has(owner)) {
      if (owners.size >= limits.owners) throw new RangeError("Owner limit reached");
      owners.add(owner);
      held.set(owner, new Map());
    }
    return owner;
  }

  function grant(owner, resource) {
    const lease = Object.freeze({ owner, resource, token: nextToken++ });
    resources.get(resource).lease = lease;
    held.get(owner).set(resource, lease);
    return lease;
  }

  function removeWaiter(waiter) {
    waiters.delete(waiter);
    const state = resources.get(waiter.resource);
    if (state) {
      const index = state.queue.indexOf(waiter);
      if (index !== -1) state.queue.splice(index, 1);
    }
  }

  function release(lease) {
    ensureOpen();
    if (!lease || typeof lease !== "object") return false;
    const state = resources.get(lease.resource);
    if (!state || state.lease !== lease) return false;
    const oldOwner = lease.owner;
    state.lease = undefined;
    held.get(oldOwner)?.delete(lease.resource);
    while (state.queue.length > 0) {
      const next = state.queue.shift();
      if (next.cancelled) continue;
      waiters.delete(next);
      const nextLease = grant(next.owner, next.resource);
      next.resolve(nextLease);
      break;
    }
    return true;
  }

  function acquire(ownerValue, resourceValue) {
    ensureOpen();
    const owner = validateName(ownerValue, "owner");
    const resource = validateName(resourceValue, "resource");
    if (!owners.has(owner) && owners.size >= limits.owners) throw new RangeError("Owner limit reached");
    if (held.get(owner)?.has(resource)) throw new Error("Owner already holds resource");
    for (const waiter of waiters) {
      if (waiter.owner === owner && waiter.resource === resource) {
        throw new Error("Owner already waits for resource");
      }
    }
    const existingState = resources.get(resource);
    if (!existingState && resources.size >= limits.resources) throw new RangeError("Resource limit reached");
    const state = existingState ?? { lease: undefined, queue: [] };
    if (state.lease && waiters.size >= limits.queued) throw new RangeError("Queued work limit reached");
    registerOwner(owner);
    if (!existingState) resources.set(resource, state);
    if (!state.lease) {
      const promise = Promise.resolve(grant(owner, resource));
      return Object.freeze({ owner, resource, promise, cancel: () => false });
    }
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const waiter = { owner, resource, resolve, reject, cancelled: false };
    state.queue.push(waiter);
    waiters.add(waiter);
    const cancel = () => {
      if (!waiters.has(waiter)) return false;
      waiter.cancelled = true;
      removeWaiter(waiter);
      reject(abortError());
      return true;
    };
    return Object.freeze({ owner, resource, promise, cancel });
  }

  function rollback(ownerValue) {
    ensureOpen();
    validateName(ownerValue, "owner");
    if (!owners.has(ownerValue)) return 0;
    for (const waiter of [...waiters]) {
      if (waiter.owner === ownerValue) {
        waiter.cancelled = true;
        removeWaiter(waiter);
        waiter.reject(abortError());
      }
    }
    const leases = [...held.get(ownerValue).values()];
    let released = 0;
    for (const lease of leases) if (release(lease)) released++;
    return released;
  }

  function waitGraph() {
    const edges = [];
    for (const waiter of waiters) {
      const state = resources.get(waiter.resource);
      if (state?.lease) {
        edges.push(Object.freeze({
          waiter: waiter.owner,
          owner: state.lease.owner,
          resource: waiter.resource,
        }));
      }
    }
    return Object.freeze(edges);
  }

  function cycles() {
    const adjacency = new Map([...owners].map((owner) => [owner, new Set()]));
    for (const edge of waitGraph()) adjacency.get(edge.waiter).add(edge.owner);
    const activeIndex = new Map();
    const visited = new Set();
    const path = [];
    let found;
    const visit = (current) => {
      if (found || visited.has(current)) return;
      visited.add(current);
      activeIndex.set(current, path.length);
      path.push(current);
      for (const next of adjacency.get(current) ?? []) {
        if (activeIndex.has(next)) {
          found = Object.freeze([...path.slice(activeIndex.get(next)), next]);
          return;
        }
        visit(next);
        if (found) return;
      }
      path.pop();
      activeIndex.delete(current);
    };
    for (const owner of owners) {
      visit(owner);
      if (found) break;
    }
    return Object.freeze(found ? [found] : []);
  }

  function snapshot() {
    const locks = [...resources.entries()].map(([resource, state]) => Object.freeze({
      resource,
      owner: state.lease?.owner,
      queued: Object.freeze(state.queue.map((waiter) => waiter.owner)),
    }));
    return Object.freeze({
      owners: Object.freeze([...owners]),
      locks: Object.freeze(locks),
      waitGraph: waitGraph(),
      cycles: cycles(),
    });
  }

  function close() {
    if (closed) return false;
    closed = true;
    for (const waiter of [...waiters]) {
      waiter.cancelled = true;
      removeWaiter(waiter);
      waiter.reject(new Error("Fixture closed while acquisition was pending"));
    }
    for (const state of resources.values()) state.lease = undefined;
    for (const heldByOwner of held.values()) heldByOwner.clear();
    return true;
  }

  return Object.freeze({ acquire, release, rollback, snapshot, close });
}
