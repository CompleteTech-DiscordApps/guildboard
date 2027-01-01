const error = (code, message) => Object.assign(new Error(message), { code });

function normalizeScope(scope) {
  if (
    !scope ||
    typeof scope.guildId !== "string" ||
    scope.guildId.length === 0 ||
    typeof scope.boardId !== "string" ||
    scope.boardId.length === 0
  ) {
    throw new TypeError("scope requires non-empty guildId and boardId strings");
  }
  return Object.freeze({ guildId: scope.guildId, boardId: scope.boardId });
}

function normalizeChanges(changes) {
  const entries = changes instanceof Map ? [...changes] : Object.entries(changes ?? {});
  const detached = new Map();
  for (const [key, value] of entries) {
    if (typeof key !== "string" || key.length === 0) {
      throw new TypeError("record keys must be non-empty strings");
    }
    detached.set(key, structuredClone(value));
  }
  return detached;
}

/**
 * A deterministic, in-memory commit visibility model. It makes no claim about
 * database isolation, transaction ordering, or durability.
 */
export function createCommitVisibilityStore({ beforePublish, beforeReply } = {}) {
  if (beforePublish !== undefined && typeof beforePublish !== "function") {
    throw new TypeError("beforePublish must be a function");
  }
  if (beforeReply !== undefined && typeof beforeReply !== "function") {
    throw new TypeError("beforeReply must be a function");
  }
  const records = new Map();
  const keyFor = (scope, key) => JSON.stringify([scope.guildId, scope.boardId, key]);

  function reader(scopeInput) {
    const scope = normalizeScope(scopeInput);
    return Object.freeze({
      read(key) {
        if (typeof key !== "string" || key.length === 0) {
          throw new TypeError("record keys must be non-empty strings");
        }
        const composite = keyFor(scope, key);
        return records.has(composite) ? structuredClone(records.get(composite)) : undefined;
      },
      readAll() {
        const observed = new Map();
        for (const [composite, value] of records) {
          const [guildId, boardId, key] = JSON.parse(composite);
          if (guildId === scope.guildId && boardId === scope.boardId) {
            observed.set(key, structuredClone(value));
          }
        }
        return observed;
      },
    });
  }

  function writer(scopeInput) {
    const scope = normalizeScope(scopeInput);
    const staged = new Map();
    let open = true;
    let committing = false;
    let generation = 0;

    const assertOpen = () => {
      if (!open) throw error("WRITER_DISPOSED", "writer has been disposed");
    };

    const handle = {
      stage(changes) {
        assertOpen();
        if (committing) throw error("COMMIT_IN_PROGRESS", "commit is in progress");
        const detached = normalizeChanges(changes);
        for (const [key, value] of detached) staged.set(key, value);
        return staged.size;
      },
      rollback() {
        assertOpen();
        if (committing) throw error("COMMIT_IN_PROGRESS", "commit is in progress");
        const discarded = staged.size;
        staged.clear();
        return discarded;
      },
      async commit() {
        assertOpen();
        if (committing) throw error("COMMIT_IN_PROGRESS", "commit is in progress");
        if (staged.size === 0) throw error("EMPTY_COMMIT", "no staged changes");

        committing = true;
        const attemptGeneration = generation;
        const changes = new Map(staged);
        const context = Object.freeze({
          scope,
          keys: Object.freeze([...changes.keys()]),
        });
        try {
          if (beforePublish) await beforePublish(context);
          assertOpen();
          if (generation !== attemptGeneration) {
            throw error("WRITER_DISPOSED", "writer was disposed before publication");
          }

          // No await occurs in this loop, so a reader observes the whole group.
          for (const [key, value] of changes) {
            records.set(keyFor(scope, key), value);
          }
          staged.clear();

          if (beforeReply) await beforeReply(context);
          assertOpen();
          return Object.freeze({ published: context.keys });
        } finally {
          committing = false;
        }
      },
      dispose() {
        if (!open) return false;
        open = false;
        generation += 1;
        staged.clear();
        return true;
      },
      get pendingCount() {
        return staged.size;
      },
    };
    return handle;
  }

  return Object.freeze({ reader, writer });
}
