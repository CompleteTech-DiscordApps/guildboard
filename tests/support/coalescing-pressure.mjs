/**
 * Deterministic, transport-free model for mixed lossy presence and durable
 * delivery pressure. It deliberately makes no claim about a production queue.
 */
export function createCoalescingPressureTrial({
  clock,
  readers = ["slow", "healthy"],
  messageBudget = 8,
  byteBudget = 4096,
  maxPresenceBytes = 1024,
  coalescingMs = 20,
  createAdapter = () => createMemoryQueueAdapter(),
}) {
  if (!clock || typeof clock.nowMs !== "function") throw new TypeError("clock.nowMs is required");
  for (const [name, value] of Object.entries({ messageBudget, byteBudget, maxPresenceBytes, coalescingMs })) {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative safe integer`);
  }
  if (!Array.isArray(readers) || readers.length < 2 || new Set(readers).size !== readers.length) {
    throw new TypeError("at least two distinct readers are required");
  }

  const accepted = [];
  let currentScope = "default";
  const states = new Map(readers.map((id) => [id, {
    adapter: createAdapter(id),
    presence: new Map(),
    delivered: new Set(),
    gaps: new Set(),
    connected: true,
    expectedRevision: 1,
  }]));

  function stateFor(id) {
    const state = states.get(id);
    if (!state) throw new RangeError(`unknown reader: ${id}`);
    return state;
  }

  function bytesOf(value) {
    return Buffer.byteLength(JSON.stringify(value), "utf8");
  }

  function occupancy(state) {
    const queued = state.adapter.inspect();
    const presenceBytes = [...state.presence.values()].reduce((sum, entry) => sum + entry.bytes, 0);
    return {
      messages: queued.length + state.presence.size,
      bytes: queued.reduce((sum, item) => sum + item.bytes, 0) + presenceBytes,
    };
  }

  function noteGap(state, revision) {
    if (!state.delivered.has(revision)) state.gaps.add(revision);
  }

  function disconnectReader(id, reason = "slow-reader") {
    const state = stateFor(id);
    if (!state.connected) return false;
    state.connected = false;
    for (const item of state.adapter.drainAll()) if (item.kind === "durable") noteGap(state, item.revision);
    state.presence.clear();
    for (const item of accepted) noteGap(state, item.revision);
    state.adapter.disconnect(reason);
    return true;
  }

  function publishPresence(participantId, sample) {
    const bytes = bytesOf(sample);
    if (bytes > maxPresenceBytes) return { accepted: false, reason: "oversized", bytes };
    const at = clock.nowMs();
    const results = {};
    for (const id of readers) {
      const state = stateFor(id);
      if (!state.connected) { results[id] = "disconnected"; continue; }
      const previous = state.presence.get(participantId);
      const used = occupancy(state);
      const nextMessages = used.messages + (previous ? 0 : 1);
      const nextBytes = used.bytes - (previous?.bytes ?? 0) + bytes;
      if (nextMessages > messageBudget || nextBytes > byteBudget) {
        results[id] = "budget";
        continue;
      }
      state.presence.set(participantId, { participantId, sample, bytes, at, scope: currentScope });
      results[id] = "queued";
    }
    return { accepted: true, bytes, readers: results };
  }

  function changeScope(scope) {
    if (scope === currentScope) return 0;
    currentScope = scope;
    let cancelled = 0;
    for (const state of states.values()) {
      cancelled += state.presence.size;
      state.presence.clear();
    }
    return cancelled;
  }

  function acceptDurable(payload) {
    const revision = accepted.length + 1;
    const item = { kind: "durable", revision, payload, bytes: bytesOf(payload) };
    accepted.push(item);
    const results = {};
    for (const id of readers) {
      const state = stateFor(id);
      if (!state.connected) {
        noteGap(state, revision);
        results[id] = "gap";
        continue;
      }
      const used = occupancy(state);
      if (used.messages + 1 > messageBudget || used.bytes + item.bytes > byteBudget) {
        disconnectReader(id, "durable-budget-exceeded");
        results[id] = "disconnected-gap";
        continue;
      }
      state.adapter.enqueue({ ...item });
      results[id] = "queued";
    }
    return { revision, readers: results };
  }

  function pump(id) {
    const state = stateFor(id);
    if (!state.connected) return [];
    const sent = [];
    for (const item of state.adapter.drain()) {
      if (item.kind === "durable") {
        if (item.revision > state.expectedRevision) {
          for (let missing = state.expectedRevision; missing < item.revision; missing += 1) noteGap(state, missing);
        }
        if (item.revision >= state.expectedRevision) {
          state.delivered.add(item.revision);
          state.gaps.delete(item.revision);
          state.expectedRevision = item.revision + 1;
        }
        sent.push({ kind: "durable", revision: item.revision, payload: item.payload });
      }
    }
    const now = clock.nowMs();
    for (const [participantId, entry] of state.presence) {
      if (now - entry.at < coalescingMs) continue;
      sent.push({ kind: "presence", participantId, sample: entry.sample, at: entry.at });
      state.presence.delete(participantId);
    }
    return sent;
  }

  function recover(id) {
    const state = stateFor(id);
    const missing = accepted.filter((item) => !state.delivered.has(item.revision));
    for (const item of missing) {
      state.delivered.add(item.revision);
      state.gaps.delete(item.revision);
    }
    state.expectedRevision = accepted.length + 1;
    state.connected = true;
    state.adapter.reconnect?.();
    return missing.map(({ revision, payload }) => ({ revision, payload }));
  }

  function snapshot(id) {
    const state = stateFor(id);
    return {
      connected: state.connected,
      queued: state.adapter.inspect().map(({ kind, revision }) => ({ kind, revision })),
      occupancy: occupancy(state),
      delivered: [...state.delivered].sort((a, b) => a - b),
      gaps: [...state.gaps].sort((a, b) => a - b),
      outcomes: accepted.map(({ revision }) => ({
        revision,
        outcome: state.delivered.has(revision)
          ? "delivered"
          : state.gaps.has(revision)
            ? "gap"
            : "queued",
      })),
    };
  }

  return { publishPresence, changeScope, acceptDurable, pump, disconnectReader, recover, snapshot };
}

export function createMemoryQueueAdapter({ loseRevisions = [] } = {}) {
  const queue = [];
  const lost = new Set(loseRevisions);
  let connected = true;
  return {
    enqueue(item) { if (connected) queue.push(item); },
    drain() {
      if (!connected) return [];
      const pending = queue.splice(0);
      return pending.filter((item) => item.kind !== "durable" || !lost.delete(item.revision));
    },
    drainAll() { return queue.splice(0); },
    inspect() { return [...queue]; },
    disconnect() { connected = false; },
    reconnect() { connected = true; },
  };
}
