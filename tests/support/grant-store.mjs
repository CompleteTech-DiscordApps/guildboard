// Transactional in-memory test double for the GrantStore policy boundary.
// It models serialization and rollback only; it is not runtime authority or SQL.
export function createGrantStore(initialStates = []) {
  const states = new Map();
  const tails = new Map();
  const transactions = new WeakMap();

  const keyOf = (guild, board) => JSON.stringify([guild, board]);
  const copy = (value) => structuredClone(value);

  for (const state of initialStates) {
    const key = keyOf(state.guild, state.board);
    if (states.has(key)) throw new TypeError("Duplicate grant-store scope");
    states.set(key, copy(state));
  }

  async function withFence(guild, board, action) {
    if (typeof guild !== "string" || !guild || typeof board !== "string" || !board)
      throw new TypeError("Invalid grant-store scope");
    if (typeof action !== "function") throw new TypeError("Invalid grant-store action");

    const key = keyOf(guild, board);
    const previous = tails.get(key) ?? Promise.resolve();
    let release;
    const current = new Promise((resolve) => {
      release = resolve;
    });
    tails.set(key, current);
    await previous;

    const tx = Object.freeze({});
    const entry = { key, guild, board, active: true, loaded: false, staged: null };
    transactions.set(tx, {
      load() {
        if (!entry.active) throw new Error("Finished grant-store transaction");
        if (!entry.loaded) {
          const stored = states.get(key);
          if (!stored) throw new Error("Unknown grant-store scope");
          entry.staged = copy(stored);
          entry.loaded = true;
        }
        return Promise.resolve(copy(entry.staged));
      },
      commit(state) {
        if (!entry.active) throw new Error("Finished grant-store transaction");
        if (!entry.loaded) throw new Error("Load before commit");
        if (state.guild !== guild || state.board !== board)
          throw new Error("Grant-store scope mismatch");
        entry.staged = copy(state);
        return Promise.resolve();
      },
    });

    try {
      const result = await action(tx);
      if (entry.staged !== null) states.set(key, copy(entry.staged));
      return result;
    } finally {
      entry.active = false;
      release();
      if (tails.get(key) === current) tails.delete(key);
    }
  }

  return Object.freeze({
    withFence,
    load(tx) {
      const operations = tx && typeof tx === "object" ? transactions.get(tx) : undefined;
      if (!operations) return Promise.reject(new Error("Invalid grant-store transaction"));
      try {
        return operations.load();
      } catch (error) {
        return Promise.reject(error);
      }
    },
    commit(tx, state) {
      const operations = tx && typeof tx === "object" ? transactions.get(tx) : undefined;
      if (!operations) return Promise.reject(new Error("Invalid grant-store transaction"));
      try {
        return operations.commit(state);
      } catch (error) {
        return Promise.reject(error);
      }
    },
    inspect(guild, board) {
      const state = states.get(keyOf(guild, board));
      return state === undefined ? undefined : copy(state);
    },
  });
}
