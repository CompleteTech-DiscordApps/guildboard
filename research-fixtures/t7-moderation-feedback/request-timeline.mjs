const statuses = new Set(["pending", "denied", "approved"]);

function snapshotKey(snapshot) {
  return JSON.stringify({
    boardId: snapshot.boardId,
    readAccess: snapshot.readAccess,
    connection: snapshot.connection,
    currentRequestId: snapshot.currentRequestId,
    drawingPermission: snapshot.drawingPermission,
    requests: snapshot.requests.map((request) => ({
      id: request.id,
      version: request.version,
      status: request.status,
      grantExpiresAt: request.grantExpiresAt ?? null,
    })),
  });
}

function validateSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) throw new TypeError("snapshot");
  if (typeof snapshot.boardId !== "string" || !snapshot.boardId) throw new TypeError("boardId");
  if (!Number.isSafeInteger(snapshot.version) || snapshot.version < 0) throw new TypeError("version");
  if (typeof snapshot.readAccess !== "boolean") throw new TypeError("readAccess");
  if (!["connected", "reconnecting"].includes(snapshot.connection)) throw new TypeError("connection");
  if (snapshot.currentRequestId !== null && typeof snapshot.currentRequestId !== "string") throw new TypeError("currentRequestId");
  if (!["none", "writer"].includes(snapshot.drawingPermission)) throw new TypeError("drawingPermission");
  if (!Array.isArray(snapshot.requests)) throw new TypeError("requests");
  const ids = new Set();
  for (const request of snapshot.requests) {
    if (!request || typeof request.id !== "string" || !request.id || ids.has(request.id)) throw new TypeError("request id");
    if (!Number.isSafeInteger(request.version) || request.version < 0) throw new TypeError("request version");
    if (!statuses.has(request.status)) throw new TypeError("request status");
    if (request.grantExpiresAt !== undefined && !Number.isFinite(request.grantExpiresAt)) throw new TypeError("grantExpiresAt");
    ids.add(request.id);
  }
  if (snapshot.currentRequestId !== null && !ids.has(snapshot.currentRequestId)) throw new TypeError("current request");
}

function summary(request, now) {
  if (request.status === "approved") {
    return request.grantExpiresAt !== undefined && request.grantExpiresAt <= now
      ? "Prior request approved; grant expired."
      : "Prior request approved.";
  }
  if (request.status === "denied") return "Prior request denied.";
  return "Request pending.";
}

export function createRequestTimeline({ now = () => Date.now() } = {}) {
  if (typeof now !== "function") throw new TypeError("now");
  const snapshots = new Map();
  let latest;
  let latestKey;
  let currentBoard;
  let currentRequestId = null;
  let visible = [];
  let drawingPermission = "none";

  return {
    apply(snapshot) {
      validateSnapshot(snapshot);
      const key = snapshotKey(snapshot);
      const previous = snapshots.get(snapshot.boardId);
      if (previous && snapshot.version < previous.snapshot.version) {
        return { changed: false, ignored: "stale", view: this.view() };
      }
      if (previous && snapshot.version === previous.snapshot.version) {
        if (key !== previous.key) return { changed: false, ignored: "conflict", view: this.view() };
        return { changed: false, ignored: "duplicate", view: this.view() };
      }

      snapshots.set(snapshot.boardId, { snapshot, key });
      if (currentBoard == null) currentBoard = snapshot.boardId;
      if (currentBoard !== snapshot.boardId) return { changed: true, view: this.view() };
      const priorCurrent = currentRequestId;
      const prior = visible.find((request) => request.id === priorCurrent);
      const priorConnection = latest?.connection;
      const priorPermission = drawingPermission;
      latest = snapshot;
      latestKey = key;
      if (!snapshot.readAccess) {
        visible = [];
        currentRequestId = null;
        drawingPermission = "none";
        return { changed: true, announcement: "Request history unavailable.", view: this.view() };
      }

      visible = snapshot.requests.map((request) => ({
        id: request.id,
        status: request.status,
        summary: summary(request, now()),
        current: request.id === snapshot.currentRequestId,
      }));
      currentRequestId = snapshot.currentRequestId;
      drawingPermission = snapshot.drawingPermission;
      let announcement;
      const next = visible.find((request) => request.id === currentRequestId);
      if (snapshot.connection === "reconnecting" && priorConnection !== "reconnecting") {
        announcement = "Reconnecting; request outcome unknown.";
      } else if (next && next.id !== priorCurrent && next.status === "pending") {
        announcement = "New drawing request pending.";
      } else if (next && next.status === "denied" && prior?.status !== "denied") {
        announcement = "Drawing request denied.";
      } else if (next && next.status === "approved" && (prior?.status !== "approved" || prior.summary !== next.summary)) {
        announcement = next.summary;
      } else if (priorPermission !== "none" && drawingPermission === "none" && visible.some((request) => request.status === "approved")) {
        announcement = "Drawing permission unavailable; prior approval is historical.";
      }
      return { changed: true, ...(announcement ? { announcement } : {}), view: this.view() };
    },

    selectBoard(boardId) {
      const record = snapshots.get(boardId);
      if (!record) return false;
      currentBoard = boardId;
      latest = record.snapshot;
      latestKey = record.key;
      const snapshot = latest;
      currentRequestId = snapshot.readAccess ? snapshot.currentRequestId : null;
      drawingPermission = snapshot.readAccess ? snapshot.drawingPermission : "none";
      visible = snapshot.readAccess ? snapshot.requests.map((request) => ({ id: request.id, status: request.status, summary: summary(request, now()), current: request.id === snapshot.currentRequestId })) : [];
      return true;
    },

    view() {
      if (!latest || !latest.readAccess) return { boardId: currentBoard ?? latest?.boardId ?? null, readAccess: false, requests: [], currentRequestId: null, drawingPermission: "none", connection: latest?.connection ?? "connected" };
      return {
        boardId: currentBoard,
        readAccess: true,
        requests: visible.map((request) => ({ ...request })),
        currentRequestId,
        drawingPermission,
        connection: latest.connection,
      };
    },
  };
}
