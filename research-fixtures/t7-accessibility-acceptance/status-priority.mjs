const LIMIT_DEFAULT = 32;
const BOARD_ID_MAX = 128;

const MESSAGE = Object.freeze({
  save: Object.freeze({
    pending: "Saving changes.",
    saved: "Changes saved.",
    rejected: "The save was rejected. Your changes remain unresolved.",
    unknown: "Save outcome is unknown. Reconnect to check the result.",
  }),
  connection: Object.freeze({
    reconnecting: "Connection lost. Reconnecting.",
    connected: "Connection restored.",
    unavailable: "Connection is unavailable.",
  }),
  permission: Object.freeze({
    lost: "Access to this board is no longer available.",
    readOnly: "Editing is unavailable. You can still view this board.",
    restored: "Editing access restored.",
  }),
  presence: Object.freeze({ changed: "Participant count updated." }),
});

const URGENT = new Set([
  "save:rejected",
  "save:unknown",
  "connection:unavailable",
  "permission:lost",
]);

function validBoardId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= BOARD_ID_MAX;
}

function keyFor(kind, state) {
  return kind === "presence" ? "presence:changed" : kind;
}

/** Synthetic announcement-priority experiment; this is not product speech behavior. */
export function createStatusPriority({ schedule, cancel = () => {}, limit = LIMIT_DEFAULT } = {}) {
  if (typeof schedule !== "function" || typeof cancel !== "function") {
    throw new TypeError("schedule and cancel functions are required");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 256) {
    throw new RangeError("limit must be an integer from 1 to 256");
  }

  let boardId = null;
  let disposed = false;
  let timer = null;
  let nextId = 1;
  let pending = [];
  let emitted = [];
  let superseded = [];
  let accessLost = false;
  let unresolvedSave = false;

  function rememberSuperseded(item) {
    superseded.push(Object.freeze({ id: item.id, boardId: item.boardId, kind: item.kind, state: item.state }));
  }

  function snapshot() {
    return Object.freeze({
      boardId,
      pending: Object.freeze(pending.map((item) => Object.freeze({ ...item }))),
      emitted: Object.freeze(emitted.map((item) => Object.freeze({ ...item }))),
      superseded: Object.freeze([...superseded]),
      disposed,
    });
  }

  function flush() {
    if (disposed) return snapshot();
    timer = null;
    emitted.push(...pending);
    pending = [];
    return snapshot();
  }

  function scheduleFlush() {
    if (timer !== null || disposed || !pending.length) return;
    const scheduling = {};
    timer = scheduling;
    const handle = schedule(flush);
    if (timer === scheduling) timer = handle ?? scheduling;
  }

  return Object.freeze({
    switchBoard(nextBoardId) {
      if (disposed) return false;
      if (!validBoardId(nextBoardId)) throw new TypeError("boardId is invalid");
      if (nextBoardId === boardId) return true;
      if (timer !== null) cancel(timer);
      timer = null;
      for (const item of pending) rememberSuperseded(item);
      pending = [];
      emitted = [];
      boardId = nextBoardId;
      accessLost = false;
      unresolvedSave = false;
      return true;
    },
    post(input) {
      if (disposed || !input || input.boardId !== boardId) return false;
      const { kind, state } = input;
      if (!MESSAGE[kind] || !Object.hasOwn(MESSAGE[kind], state)) return false;
      const channel = URGENT.has(`${kind}:${state}`) ? "alert" : "status";
      const item = {
        id: nextId++,
        boardId,
        kind,
        state,
        channel,
        text: MESSAGE[kind][state],
        key: keyFor(kind, state),
      };
      if (kind === "presence") {
        const count = Number.isSafeInteger(input.count) && input.count >= 0 ? input.count : 0;
        item.text = `Participants: ${count}.`;
      }

      if (kind === "permission" && state === "lost") accessLost = true;
      if (kind === "permission" && state === "restored") accessLost = false;

      const untrustedSuccess = kind === "save" && state === "saved" && (
        accessLost || (unresolvedSave && input.confirmed !== true)
      );
      if (untrustedSuccess) {
        rememberSuperseded(item);
        return false;
      }

      if (kind === "save" && state === "saved" && input.confirmed === true) {
        unresolvedSave = false;
        for (let pendingIndex = pending.length - 1; pendingIndex >= 0; pendingIndex -= 1) {
          const old = pending[pendingIndex];
          if (old.kind === "save" && (old.state === "unknown" || old.state === "rejected")) {
            rememberSuperseded(old);
            pending.splice(pendingIndex, 1);
          }
        }
      }

      const accessLoss = kind === "permission" && state === "lost";
      const unresolvedLoss = kind === "save" && (state === "unknown" || state === "rejected");
      if (unresolvedLoss) unresolvedSave = true;
      if (accessLoss || unresolvedLoss) {
        for (let pendingIndex = pending.length - 1; pendingIndex >= 0; pendingIndex -= 1) {
          const old = pending[pendingIndex];
          if (old.channel === "status" && (accessLoss || old.kind === "save")) {
            rememberSuperseded(old);
            pending.splice(pendingIndex, 1);
          }
        }
      }

      const index = pending.findIndex((old) => old.key === item.key && old.channel === channel);
      if (index >= 0) {
        rememberSuperseded(pending[index]);
        pending.splice(index, 1);
      }
      if (pending.length >= limit) {
        const expendable = pending.findIndex((old) => old.channel === "status" && old.key !== "save:saved");
        if (expendable < 0) {
          rememberSuperseded(item);
          return false;
        }
        rememberSuperseded(pending[expendable]);
        pending.splice(expendable, 1);
      }
      if (accessLoss) {
        for (let pendingIndex = pending.length - 1; pendingIndex >= 0; pendingIndex -= 1) {
          const old = pending[pendingIndex];
          if (old.channel === "status") {
            rememberSuperseded(old);
            pending.splice(pendingIndex, 1);
          }
        }
      }
      pending.push(Object.freeze(item));
      scheduleFlush();
      return true;
    },
    flush,
    snapshot,
    dispose() {
      if (disposed) return;
      if (timer !== null) cancel(timer);
      timer = null;
      for (const item of pending) rememberSuperseded(item);
      pending = [];
      disposed = true;
    },
  });
}
