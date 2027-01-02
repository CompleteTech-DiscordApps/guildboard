function requiredText(value, name) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
  return value;
}

function scopedBoard(value) {
  if (!value || typeof value !== "object") return null;
  if (typeof value.guildId !== "string" || !value.guildId) return null;
  if (typeof value.boardId !== "string" || !value.boardId) return null;
  return Object.freeze({
    guildId: value.guildId,
    boardId: value.boardId,
    title: typeof value.title === "string" ? value.title : "",
  });
}

function identity(board) {
  return `${board.guildId.length}:${board.guildId}${board.boardId.length}:${board.boardId}`;
}

export function createBoardSwitchResults({ activeGuildId = null, currentBoard = null } = {}) {
  let activeGuild = activeGuildId;
  let query = "";
  let generation = 0;
  let requestId = 0;
  let current = scopedBoard(currentBoard);
  let results = [];
  let nextCursor = null;
  let status = "idle";
  let failure = null;
  let pending = null;
  let acceptedCursors = new Set();

  if (activeGuild !== null) requiredText(activeGuild, "activeGuildId");
  if (currentBoard && !current) throw new TypeError("currentBoard must have scoped guild and board ids");

  function snapshot() {
    return Object.freeze({
      activeGuildId: activeGuild,
      query,
      generation,
      currentBoard: current,
      results: Object.freeze([...results]),
      nextCursor,
      status,
      failure,
      pending: pending && Object.freeze({ ...pending }),
    });
  }

  function issue(cursor) {
    const request = Object.freeze({
      id: ++requestId,
      generation,
      guildId: activeGuild,
      query,
      cursor,
    });
    pending = request;
    failure = null;
    status = "loading";
    return request;
  }

  function matches(request) {
    return Boolean(request && pending && request.id === pending.id &&
      request.generation === generation && request.guildId === activeGuild &&
      request.query === query && request.cursor === pending.cursor);
  }

  return Object.freeze({
    beginSearch(guildId, nextQuery) {
      activeGuild = requiredText(guildId, "guildId");
      query = typeof nextQuery === "string" ? nextQuery : "";
      generation += 1;
      results = [];
      nextCursor = null;
      failure = null;
      acceptedCursors = new Set();
      return issue(null);
    },

    requestNextPage() {
      if (pending || status === "unavailable" || nextCursor === null || acceptedCursors.has(nextCursor)) return null;
      return issue(nextCursor);
    },

    acceptPage(request, page) {
      if (!matches(request) || !page || !Array.isArray(page.items)) return false;
      const requestedCursor = pending.cursor;
      const continuation = page.nextCursor;
      if (continuation !== null && (typeof continuation !== "string" || continuation.length === 0)) return false;
      if (continuation !== null && (continuation === requestedCursor || acceptedCursors.has(continuation))) return false;

      const known = new Set(results.map(identity));
      for (const value of page.items) {
        const board = scopedBoard(value);
        if (!board || board.guildId !== activeGuild) continue;
        const key = identity(board);
        if (!known.has(key)) {
          known.add(key);
          results.push(board);
        }
      }
      if (requestedCursor !== null) acceptedCursors.add(requestedCursor);
      pending = null;
      nextCursor = continuation;
      failure = null;
      status = results.length === 0 && continuation === null ? "no-results" : "ready";
      return true;
    },

    failPage(request, reason = "Request failed") {
      if (!matches(request)) return false;
      pending = null;
      failure = Object.freeze({ cursor: request.cursor, message: String(reason) });
      status = "retryable-failure";
      return true;
    },

    retry() {
      if (status !== "retryable-failure" || !failure) return null;
      return issue(failure.cursor);
    },

    withdrawAccess(guildId) {
      if (guildId !== activeGuild) return false;
      generation += 1;
      results = [];
      nextCursor = null;
      pending = null;
      failure = null;
      acceptedCursors = new Set();
      status = "unavailable";
      return true;
    },

    switchBoard(value) {
      const board = scopedBoard(value);
      if (!board || board.guildId !== activeGuild || !results.some((item) => identity(item) === identity(board))) return false;
      current = board;
      return true;
    },

    snapshot,
  });
}
