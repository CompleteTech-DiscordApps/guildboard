const OUTCOMES = new Set(["pending", "accepted", "interrupted", "rejected", "unknown"]);
const MAX_REVISION = (1n << 64n) - 1n;

function validScope(scope) {
  return scope !== null && typeof scope === "object" &&
    ["guildId", "boardId", "lineageId", "actorUserId", "operationId"].every(
      (key) => typeof scope[key] === "string" && scope[key].length > 0,
    );
}

function boardContext(scope) {
  return JSON.stringify([scope.guildId, scope.boardId, scope.lineageId]);
}

function operationKey(scope) {
  return JSON.stringify([
    scope.guildId,
    scope.boardId,
    scope.lineageId,
    scope.actorUserId,
    scope.operationId,
  ]);
}

function validRevision(revision) {
  if (typeof revision !== "string" || !/^(0|[1-9][0-9]*)$/.test(revision)) return false;
  try {
    return BigInt(revision) <= MAX_REVISION;
  } catch {
    return false;
  }
}

function assertContext(context) {
  if (context === null) return;
  if (!context || typeof context !== "object" ||
      ["guildId", "boardId", "lineageId"].some((key) => typeof context[key] !== "string" || !context[key])) {
    throw new TypeError("current context must identify a board lineage");
  }
}

function publicEntry(record) {
  const historical = record.historical;
  let label;
  if (record.outcome === "pending") label = historical ? "Earlier board: saving" : "Saving";
  else if (record.outcome === "interrupted") label = historical ? "Earlier board: save interrupted" : "Save interrupted";
  else if (record.outcome === "rejected") label = historical ? "Earlier board: save rejected" : "Save rejected";
  else if (record.outcome === "unknown") label = historical ? "Earlier board: save result unknown" : "Save result unknown";
  else if (historical) label = "Confirmed for an earlier board version";
  else label = `Saved at revision ${record.revision}`;
  return { label, outcome: record.outcome, revision: record.revision, historical };
}

function assertRecord(record) {
  if (!record || typeof record !== "object" || !validScope(record.scope) || !OUTCOMES.has(record.outcome)) {
    throw new TypeError("invalid activity record");
  }
  if (record.outcome === "accepted" && !validRevision(record.revision)) throw new TypeError("invalid accepted revision");
  if (record.outcome !== "accepted" && record.revision !== null) throw new TypeError("non-accepted outcome cannot have a revision");
}

/** An in-memory, presentation-only history for already classified synthetic outcomes. */
export function createStatusHistory({ limit = 20, current = null } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError("limit must be a positive safe integer");
  assertContext(current);

  let context = current === null ? null : { ...current };
  let savedRevision = null;
  let omitted = 0;
  let sequence = 0;
  let records = new Map();

  function clear() {
    records.clear();
    savedRevision = null;
    omitted = 0;
    sequence = 0;
  }

  function entries() {
    return [...records.values()]
      .filter(() => context !== null)
      .sort((a, b) => b.sequence - a.sequence)
      .map((record) => publicEntry({
        ...record,
        historical: boardContext(record.scope) !== boardContext(context),
      }));
  }

  return {
    notify(notification) {
      if (!notification || typeof notification !== "object") throw new TypeError("notification is required");
      const { scope, outcome } = notification;
      if (!validScope(scope) || !OUTCOMES.has(outcome)) throw new TypeError("invalid notification");
      const revision = outcome === "accepted" ? notification.revision : null;
      if (outcome === "accepted" && !validRevision(revision)) throw new TypeError("accepted outcome needs a canonical revision");
      if (context === null) context = { guildId: scope.guildId, boardId: scope.boardId, lineageId: scope.lineageId };
      if (context === null) return false;

      const key = operationKey(scope);
      const existing = records.get(key);
      const terminal = existing && (existing.outcome === "accepted" || existing.outcome === "rejected");
      if (terminal) return false;

      const record = {
        scope: { ...scope },
        outcome,
        revision,
        historical: boardContext(scope) !== boardContext(context),
        sequence: ++sequence,
      };
      records.set(key, record);
      if (outcome === "accepted" && boardContext(scope) === boardContext(context) &&
          (savedRevision === null || BigInt(revision) > BigInt(savedRevision))) {
        savedRevision = revision;
      }
      if (records.size > limit) {
        const oldest = [...records.entries()].sort((a, b) => a[1].sequence - b[1].sequence)[0][0];
        records.delete(oldest);
        omitted += 1;
      }
      return true;
    },

    setContext(next) {
      assertContext(next);
      if (next === null) clear();
      context = next === null ? null : { ...next };
      savedRevision = context === null ? null : [...records.values()]
        .filter((record) => record.outcome === "accepted" && boardContext(record.scope) === boardContext(context))
        .reduce((max, record) => max === null || BigInt(record.revision) > BigInt(max) ? record.revision : max, null);
    },

    withdrawRead() {
      clear();
      context = null;
    },

    clearContext() {
      clear();
      context = null;
    },

    entries,
    savedRevision: () => savedRevision,
    omitted: () => omitted,
    omissionLabel: () => omitted === 0
      ? null
      : `${omitted} older activity item${omitted === 1 ? "" : "s"} omitted`,

    snapshot() {
      return {
        version: 1,
        current: context === null ? null : { guildId: context.guildId, boardId: context.boardId, lineageId: context.lineageId },
        savedRevision,
        omitted,
        sequence,
        records: [...records.values()].map((record) => ({
          scope: { ...record.scope },
          outcome: record.outcome,
          revision: record.revision,
          sequence: record.sequence,
        })),
      };
    },

    restore(snapshot) {
      if (!snapshot || typeof snapshot !== "object" || snapshot.version !== 1 || !Array.isArray(snapshot.records) ||
          !Number.isSafeInteger(snapshot.omitted) || snapshot.omitted < 0 ||
          !Number.isSafeInteger(snapshot.sequence) || snapshot.sequence < 0) {
        throw new TypeError("invalid activity snapshot");
      }
      assertContext(snapshot.current);
      const nextRecords = new Map();
      let maxSequence = 0;
      for (const record of snapshot.records) {
        assertRecord(record);
        if (!Number.isSafeInteger(record.sequence) || record.sequence < 1 || nextRecords.has(operationKey(record.scope))) {
          throw new TypeError("invalid activity snapshot record");
        }
        if (snapshot.current === null) {
          throw new TypeError("snapshot contains activity outside its current board");
        }
        nextRecords.set(operationKey(record.scope), {
          ...record,
          scope: { ...record.scope },
          historical: boardContext(record.scope) !== boardContext(snapshot.current),
        });
        maxSequence = Math.max(maxSequence, record.sequence);
      }
      if (nextRecords.size > limit || snapshot.sequence < maxSequence ||
          (snapshot.savedRevision !== null && !validRevision(snapshot.savedRevision))) {
        throw new TypeError("invalid activity snapshot bounds");
      }
      const confirmed = [...nextRecords.values()]
        .filter((record) => record.outcome === "accepted" && boardContext(record.scope) === (snapshot.current === null ? null : boardContext(snapshot.current)))
        .reduce((max, record) => max === null || BigInt(record.revision) > BigInt(max) ? record.revision : max, null);
      if (confirmed !== snapshot.savedRevision) throw new TypeError("snapshot saved revision does not match confirmations");
      records = nextRecords;
      context = snapshot.current === null ? null : { ...snapshot.current };
      savedRevision = snapshot.savedRevision;
      omitted = snapshot.omitted;
      sequence = snapshot.sequence;
    },
  };
}

