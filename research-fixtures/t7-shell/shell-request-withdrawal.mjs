const actions = new Set(["request-withdrawal"]);
const outcomes = new Set([
  "pending",
  "withdrawal-requested",
  "removed",
  "moderator-approved",
  "moderator-rejected",
  "cancelled",
  "unknown",
]);

function requireId(value, label) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${label} must be a non-empty string`);
  }
  return value;
}

function boardFor(model, boardId) {
  requireId(boardId, "boardId");
  let board = model.boards.get(boardId);
  if (!board) {
    board = {
      requestId: null,
      outcome: "unknown",
      availableActions: [],
      connected: false,
      askedToWithdraw: false,
      focusReturn: null,
    };
    model.boards.set(boardId, board);
  }
  return board;
}

/** Create an in-memory feedback model for synthetic observations. */
export function createWithdrawalFixture() {
  return { boards: new Map() };
}

/**
 * Apply an externally supplied observation. Only its availableActions can
 * enable an action; this fixture does not infer write capability.
 */
export function observeWithdrawal(model, boardId, observation) {
  const board = boardFor(model, boardId);
  if (!observation || typeof observation !== "object") {
    throw new TypeError("observation must be an object");
  }
  const requestId = observation.requestId == null
    ? null
    : requireId(observation.requestId, "requestId");
  const connected = observation.connected;
  const availableActions = observation.availableActions;
  const outcome = observation.outcome;
  if (typeof connected !== "boolean") throw new TypeError("connected must be a boolean");
  if (!Array.isArray(availableActions) || availableActions.some((action) => !actions.has(action))) {
    throw new TypeError("availableActions must contain only supplied supported actions");
  }
  if (!outcomes.has(outcome)) throw new TypeError("outcome is not a supported observation");

  // A late observation for an older request cannot settle the current request.
  if (board.requestId !== null && requestId !== null && requestId !== board.requestId) {
    const terminal = new Set(["removed", "moderator-approved", "moderator-rejected", "cancelled"]);
    if (!terminal.has(board.outcome)) return snapshot(board);
  }

  if (requestId !== board.requestId) {
    board.requestId = requestId;
    board.askedToWithdraw = false;
    board.focusReturn = null;
  }
  board.connected = connected;
  board.availableActions = connected ? [...new Set(availableActions)] : [];
  board.outcome = connected
    ? (board.askedToWithdraw && outcome === "pending" ? "withdrawal-requested" : outcome)
    : (board.askedToWithdraw ? "unknown" : outcome);
  if (board.outcome === "removed" || board.outcome === "moderator-approved"
    || board.outcome === "moderator-rejected" || board.outcome === "cancelled") {
    board.availableActions = [];
  }
  return snapshot(board);
}

/** Record an activation as a request for withdrawal, never as removal. */
export function activateWithdrawal(model, boardId, { focusReturn } = {}) {
  const board = boardFor(model, boardId);
  if (!board.connected || !board.requestId || !board.availableActions.includes("request-withdrawal")) {
    return { accepted: false, request: null, state: snapshot(board) };
  }
  if (board.askedToWithdraw) {
    return { accepted: false, request: null, state: snapshot(board) };
  }
  board.askedToWithdraw = true;
  board.focusReturn = typeof focusReturn === "string" && focusReturn.length > 0 ? focusReturn : null;
  board.outcome = "withdrawal-requested";
  return {
    accepted: true,
    request: { boardId, requestId: board.requestId, action: "request-withdrawal" },
    state: snapshot(board),
  };
}

/** Report the remembered focus destination after a control disappears. */
export function focusReturnTarget(model, boardId) {
  return boardFor(model, boardId).focusReturn;
}

function snapshot(board) {
  return {
    requestId: board.requestId,
    outcome: board.outcome,
    connected: board.connected,
    availableActions: [...board.availableActions],
    withdrawalControlVisible: board.connected && board.availableActions.includes("request-withdrawal"),
    askedToWithdraw: board.askedToWithdraw,
    focusReturn: board.focusReturn,
  };
}
