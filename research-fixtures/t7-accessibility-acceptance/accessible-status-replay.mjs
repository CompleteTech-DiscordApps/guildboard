const MAX_REVISION = 18_446_744_073_709_551_615n;

function requireBoardId(value) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError("Board ID must be a nonempty string");
  }
  return value;
}

function requireOperationId(value) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError("Operation ID must be a nonempty string");
  }
  return value;
}

function requireRevision(value) {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,19})$/u.test(value) || BigInt(value) > MAX_REVISION) {
    throw new TypeError("Revision must be a canonical unsigned 64-bit decimal string");
  }
  return value;
}

function getBoard(boards, boardId) {
  let board = boards.get(boardId);
  if (!board) {
    board = {
      boardId,
      editCount: 0,
      savedEditCount: 0,
      savedRevision: null,
      phase: "ready",
      operation: null,
      submissions: 0,
      readAuthorized: true,
      cachedSummary: null,
    };
    boards.set(boardId, board);
  }
  return board;
}

function summaryFor(board) {
  let status = board.phase;
  let message;
  if (status === "ready") message = "No edits are waiting to be saved.";
  if (status === "draft") {
    message = board.savedRevision === null
      ? "New edits are not saved yet."
      : `New edits are not saved yet. Revision ${board.savedRevision} is the latest saved revision.`;
  }
  if (status === "pending") {
    message = board.editCount > board.operation.editCount
      ? "A save is pending; newer edits are also not saved yet."
      : "A save is pending. Its outcome is not confirmed yet.";
  }
  if (status === "unknown") message = "The save outcome is unknown. Retry the same operation to check its receipt.";
  if (status === "saved") message = `Revision ${board.savedRevision} is saved.`;
  return {
    boardId: board.boardId,
    status,
    savedRevision: board.savedRevision,
    message,
    operationId: board.operation?.id ?? null,
  };
}

function copySummary(summary) {
  return summary === null ? null : { ...summary };
}

/**
 * Replay synthetic save events and compare visible and on-demand accessible
 * observations. This fixture models presentation evidence only; it does not
 * submit operations or verify a server, browser, screen reader, or Discord.
 */
export function createAccessibleStatusReplay() {
  const boards = new Map();

  function apply(event) {
    if (!event || typeof event !== "object" || Array.isArray(event)) {
      throw new TypeError("Event must be an object");
    }
    const boardId = requireBoardId(event.boardId);
    if (event.type === "edit") {
      const board = getBoard(boards, boardId);
      board.editCount += 1;
      if (board.phase === "ready" || board.phase === "saved" || board.phase === "draft") {
        board.phase = "draft";
      }
      return;
    }
    if (!new Set(["submit", "disconnect", "retry", "receipt", "access-loss", "access-restored"]).has(event.type)) {
      throw new TypeError(`Unknown event type: ${String(event.type)}`);
    }
    const operationId = event.type === "submit" || event.type === "receipt"
      ? requireOperationId(event.operationId)
      : null;
    const revision = event.type === "receipt" ? requireRevision(event.revision) : null;
    const board = boards.get(boardId);
    if (!board) throw new RangeError("Unknown board ID");
    switch (event.type) {
      case "submit": {
        if (board.phase !== "draft") throw new Error("Only a draft can be submitted");
        board.operation = { id: operationId, editCount: board.editCount };
        board.phase = "pending";
        board.submissions += 1;
        board.cachedSummary = null;
        return;
      }
      case "disconnect":
        if (board.phase !== "pending") throw new Error("Only a pending save can become unknown");
        board.phase = "unknown";
        board.cachedSummary = null;
        return;
      case "retry":
        if (board.phase !== "unknown" || !board.operation) throw new Error("Retry requires an unknown save outcome");
        board.phase = "pending";
        board.submissions += 1;
        board.cachedSummary = null;
        return;
      case "receipt": {
        if ((board.phase !== "pending" && board.phase !== "unknown") || !board.operation) {
          throw new Error("Receipt requires a pending or unknown save");
        }
        if (operationId !== board.operation.id) throw new Error("Receipt does not match the pending operation");
        if (board.savedRevision !== null && BigInt(revision) <= BigInt(board.savedRevision)) {
          throw new Error("Receipt revision must advance the saved revision");
        }
        board.savedRevision = revision;
        board.savedEditCount = board.operation.editCount;
        board.phase = board.editCount > board.savedEditCount ? "draft" : "saved";
        board.operation = null;
        board.cachedSummary = null;
        return;
      }
      case "access-loss":
        board.readAuthorized = false;
        board.cachedSummary = null;
        return;
      case "access-restored":
        board.readAuthorized = true;
        board.cachedSummary = null;
        return;
      default:
        throw new TypeError(`Unknown event type: ${String(event.type)}`);
    }
  }

  function query(boardIdValue, { canRead = true } = {}) {
    const boardId = requireBoardId(boardIdValue);
    const board = boards.get(boardId);
    if (!board) throw new RangeError("Unknown board ID");
    if (!canRead || !board.readAuthorized) {
      board.cachedSummary = null;
      return null;
    }
    board.cachedSummary = summaryFor(board);
    return copySummary(board.cachedSummary);
  }

  function observe({ boardId: boardIdValue, visibleStatus, accessibleSummary } = {}) {
    const boardId = requireBoardId(boardIdValue);
    const expected = query(boardId);
    const mismatches = [];
    if (expected === null) {
      if (visibleStatus !== null && visibleStatus !== undefined) {
        mismatches.push({ field: "visibleStatus", expected: null, actual: visibleStatus, reason: "protected status must be cleared" });
      }
      if (accessibleSummary !== null && accessibleSummary !== undefined) {
        mismatches.push({ field: "accessibleSummary", expected: null, actual: accessibleSummary, reason: "protected summary must be cleared" });
      }
      return { ok: mismatches.length === 0, mismatches };
    }
    if (typeof visibleStatus !== "string") {
      mismatches.push({ field: "visibleStatus", expected: expected.status, actual: visibleStatus ?? null, reason: "missing or invalid visible status" });
    } else if (visibleStatus !== expected.status) {
      mismatches.push({ field: "visibleStatus", expected: expected.status, actual: visibleStatus, reason: "status mismatch" });
    }
    if (!accessibleSummary || typeof accessibleSummary !== "object" || Array.isArray(accessibleSummary)) {
      mismatches.push({ field: "accessibleSummary", expected, actual: accessibleSummary ?? null, reason: "missing or invalid accessible summary" });
    } else {
      for (const field of ["boardId", "status", "savedRevision", "message", "operationId"]) {
        if (!Object.hasOwn(accessibleSummary, field)) {
          mismatches.push({ field: `accessibleSummary.${field}`, expected: expected[field], actual: null, reason: "missing field" });
        } else if (accessibleSummary[field] !== expected[field]) {
          mismatches.push({ field: `accessibleSummary.${field}`, expected: expected[field], actual: accessibleSummary[field], reason: field === "savedRevision" ? "stale or mismatched revision" : "summary mismatch" });
        }
      }
    }
    return { ok: mismatches.length === 0, mismatches };
  }

  function metrics(boardIdValue) {
    const boardId = requireBoardId(boardIdValue);
    const board = boards.get(boardId);
    if (!board) return { boardId, submissions: 0, editCount: 0, phase: "absent" };
    return { boardId, submissions: board.submissions, editCount: board.editCount, phase: board.phase };
  }

  return { apply, query, observe, metrics };
}
