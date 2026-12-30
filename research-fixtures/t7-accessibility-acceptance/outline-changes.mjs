const REVISION = /^(0|[1-9][0-9]*)$/;

function copyObjects(objects) {
  if (!Array.isArray(objects)) throw new TypeError("Authorized snapshot objects must be an array");
  const result = new Map();
  for (const object of objects) {
    if (!object || typeof object !== "object" || Array.isArray(object)) {
      throw new TypeError("Each outline object must be an object");
    }
    if (typeof object.id !== "string" || object.id.length === 0) {
      throw new TypeError("Each outline object needs a stable ID");
    }
    if (typeof object.revision !== "string" || !REVISION.test(object.revision)) {
      throw new TypeError("Each outline object needs a canonical revision");
    }
    if (result.has(object.id)) throw new TypeError("Outline object IDs must be unique");
    result.set(object.id, object.revision);
  }
  return result;
}

function compare(base, next) {
  let added = 0;
  let removed = 0;
  let updated = 0;
  for (const [id, revision] of next) {
    if (!base.has(id)) added += 1;
    else if (base.get(id) !== revision) updated += 1;
  }
  for (const id of base.keys()) if (!next.has(id)) removed += 1;
  return { added, removed, updated };
}

function formatCount(count, singular, plural) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function messageFor({ added, removed, updated }) {
  const parts = [];
  if (added) parts.push(formatCount(added, "object added", "objects added"));
  if (removed) parts.push(formatCount(removed, "object removed", "objects removed"));
  if (updated) parts.push(formatCount(updated, "object updated", "objects updated"));
  return parts.length ? `Board changes: ${parts.join(", ")}.` : "";
}

/**
 * Coalesces authorized outline snapshots into short, polite, content-free updates.
 * Inject schedule/cancel in tests to use a deterministic clock.
 */
export function createOutlineChangeAnnouncer({ announce, schedule, cancel, intervalMs = 1000 }) {
  if (typeof announce !== "function") throw new TypeError("announce must be a function");
  const setTimer = schedule ?? globalThis.setTimeout;
  const clearTimer = cancel ?? globalThis.clearTimeout;
  if (typeof setTimer !== "function" || typeof clearTimer !== "function") {
    throw new TypeError("schedule and cancel must be timer functions");
  }
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    throw new RangeError("intervalMs must be a positive finite number");
  }

  let boardId = null;
  let snapshotRevision = null;
  let objects = null;
  let batchBase = null;
  let timer = null;
  let timerGeneration = 0;
  let disposed = false;

  function clearBatch() {
    timerGeneration += 1;
    if (timer !== null) clearTimer(timer);
    timer = null;
    batchBase = null;
  }

  function scheduleBatch() {
    const generation = ++timerGeneration;
    timer = setTimer(() => {
      if (disposed || generation !== timerGeneration) return;
      timer = null;
      const text = messageFor(compare(batchBase, objects));
      batchBase = null;
      if (text) announce(text);
    }, intervalMs);
  }

  function observe(snapshot) {
    if (disposed) return false;
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
      throw new TypeError("Snapshot must be an object");
    }
    if (typeof snapshot.boardId !== "string" || snapshot.boardId.length === 0) {
      throw new TypeError("Snapshot needs a board ID");
    }

    const switched = boardId !== snapshot.boardId;
    if (switched) {
      clearBatch();
      boardId = snapshot.boardId;
      snapshotRevision = null;
      objects = null;
    }

    if (snapshot.readAccess !== true) {
      clearBatch();
      snapshotRevision = null;
      objects = null;
      return false;
    }

    if (typeof snapshot.revision !== "string" || !REVISION.test(snapshot.revision)) {
      throw new TypeError("Authorized snapshot needs a canonical revision");
    }
    const next = copyObjects(snapshot.objects);
    if (objects === null) {
      objects = next;
      snapshotRevision = snapshot.revision;
      return true;
    }
    if (BigInt(snapshot.revision) <= BigInt(snapshotRevision)) return false;

    const baseline = batchBase ?? objects;
    const changes = compare(baseline, next);
    objects = next;
    snapshotRevision = snapshot.revision;
    if (changes.added === 0 && changes.removed === 0 && changes.updated === 0) {
      if (batchBase !== null) clearBatch();
      return true;
    }
    if (batchBase === null) {
      batchBase = new Map(baseline);
      scheduleBatch();
    }
    return true;
  }

  function dispose() {
    if (disposed) return;
    clearBatch();
    disposed = true;
    boardId = null;
    snapshotRevision = null;
    objects = null;
  }

  return { observe, dispose };
}
