const HEADING_FOCUS = Object.freeze({ kind: "heading", id: "request-queue-heading" });
const ACTIONS = new Set(["approve", "deny", "withdraw"]);
const OUTCOMES = new Set(["approved", "denied", "withdrawn", "unavailable"]);

/**
 * Pure synthetic view model for moderator request feedback and focus.
 * Focus recovery order after row removal is next row, previous row, then heading.
 */
export function createRequestQueue({ boardId, requests = [], access = "moderator" }) {
  if (typeof boardId !== "string" || boardId.length === 0) throw new TypeError("boardId is required");
  let state = {
    boardId,
    access: access === "moderator" ? "moderator" : "unavailable",
    requests: access === "moderator" ? normalize(requests) : [],
    focus: HEADING_FOCUS,
    feedback: [],
  };
  let nextOperation = 1;
  const operations = new Map();

  function replaceRequests(next) {
    const before = state.requests;
    const previousIndex = focusedIndex(state.focus, before);
    const normalized = normalize(next);
    let focus = state.focus;
    if (focus.kind === "action" && !normalized.some((request) => request.requestId === focus.requestId)) {
      const nextRow = normalized[previousIndex];
      const previousRow = normalized[previousIndex - 1];
      focus = nextRow
        ? { kind: "action", action: "approve", requestId: nextRow.requestId }
        : previousRow
          ? { kind: "action", action: "approve", requestId: previousRow.requestId }
          : HEADING_FOCUS;
    }
    state = { ...state, requests: normalized, focus };
  }

  return Object.freeze({
    getState: () => structuredClone(state),
    focus(action, requestId) {
      if (!ACTIONS.has(action) || !state.requests.some((request) => request.requestId === requestId)) return false;
      state = { ...state, focus: { kind: "action", action, requestId } };
      return true;
    },
    replaceRequests(next) {
      if (state.access !== "moderator") return false;
      replaceRequests(next);
      return true;
    },
    submit(requestId, action, { moderatorId } = {}) {
      const request = state.requests.find((item) => item.requestId === requestId);
      if (state.access !== "moderator" || !ACTIONS.has(action) || !request || request.status !== "pending") {
        return { acceptedForSubmission: false, boardId: state.boardId, requestId, action, moderatorId };
      }
      const operation = {
        acceptedForSubmission: true,
        operationId: `queue-op-${nextOperation++}`,
        boardId: state.boardId,
        requestId,
        action,
        moderatorId,
      };
      operations.set(operation.operationId, operation);
      state = {
        ...state,
        requests: state.requests.map((item) => item.requestId === requestId
          ? { ...item, status: "pending-submission" }
          : item),
        feedback: [...state.feedback, { kind: "pending", requestId, action }],
      };
      return { ...operation };
    },
    settle(reply) {
      if (!reply || !OUTCOMES.has(reply.outcome)) return false;
      const original = operations.get(reply.operationId);
      if (!original || original.boardId !== state.boardId || original.boardId !== reply.boardId ||
          original.requestId !== reply.requestId || original.action !== reply.action) return false;
      const request = state.requests.find((item) => item.requestId === original.requestId);
      if (!request || request.status !== "pending-submission") return false;
      operations.delete(reply.operationId);
      state = {
        ...state,
        requests: state.requests.map((item) => item.requestId === original.requestId
          ? { ...item, status: reply.outcome }
          : item),
        feedback: [...state.feedback, { kind: reply.outcome, requestId: original.requestId }],
      };
      return true;
    },
    switchBoard(nextBoardId, nextRequests = []) {
      if (typeof nextBoardId !== "string" || nextBoardId.length === 0) throw new TypeError("boardId is required");
      state = {
        boardId: nextBoardId,
        access: state.access,
        requests: state.access === "moderator" ? normalize(nextRequests) : [],
        focus: HEADING_FOCUS,
        feedback: [],
      };
    },
    setAccess(nextAccess) {
      if (nextAccess !== "moderator" && nextAccess !== "unavailable") throw new TypeError("unsupported access state");
      state = {
        ...state,
        access: nextAccess,
        requests: nextAccess === "moderator" ? state.requests : [],
        focus: nextAccess === "moderator" ? state.focus : HEADING_FOCUS,
        feedback: nextAccess === "moderator" ? state.feedback : [],
      };
    },
  });
}

function normalize(requests) {
  if (!Array.isArray(requests)) throw new TypeError("requests must be an array");
  const seen = new Set();
  return requests.map(({ requestId, status = "pending" }) => {
    if (typeof requestId !== "string" || requestId.length === 0 || seen.has(requestId)) {
      throw new TypeError("request identities must be unique non-empty opaque strings");
    }
    if (typeof status !== "string") throw new TypeError("request status must be a string");
    seen.add(requestId);
    return { requestId, status };
  });
}

function focusedIndex(focus, requests) {
  return focus.kind === "action" ? requests.findIndex((request) => request.requestId === focus.requestId) : -1;
}
