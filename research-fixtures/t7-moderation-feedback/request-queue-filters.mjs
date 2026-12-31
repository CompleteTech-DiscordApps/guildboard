const STATUSES = ["pending", "approved", "denied"];
const EMPTY_COUNTS = Object.freeze({ all: 0, pending: 0, approved: 0, denied: 0 });
const UINT64_MAX = 18446744073709551615n;

function unavailable(reason) {
  return {
    status: "unavailable",
    reason,
    counts: { ...EMPTY_COUNTS },
    rows: [],
    selection: { state: "none" },
    actionableTarget: null,
  };
}

function validRevision(value) {
  if (typeof value !== "string" || !/^(0|[1-9]\d*)$/.test(value)) return false;
  try {
    return BigInt(value) <= UINT64_MAX;
  } catch {
    return false;
  }
}

function validRequest(request) {
  if (!request || typeof request !== "object" || Array.isArray(request)) return false;
  if (typeof request.requestId !== "string" || request.requestId.length === 0) return false;
  if (typeof request.requesterId !== "string" || request.requesterId.length === 0) return false;
  if (typeof request.displayName !== "string" || request.displayName.length === 0) return false;
  if (!STATUSES.includes(request.status)) return false;
  if (typeof request.requestedAt !== "string" || request.requestedAt.length === 0) return false;
  return Number.isFinite(Date.parse(request.requestedAt));
}

function validSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return false;
  if (snapshot.version !== 1) return false;
  if (typeof snapshot.boardId !== "string" || snapshot.boardId.length === 0) return false;
  if (typeof snapshot.lineageId !== "string" || snapshot.lineageId.length === 0) return false;
  if (!validRevision(snapshot.revision)) return false;
  if (!Array.isArray(snapshot.requests) || snapshot.requests.length > 50) return false;
  const ids = new Set();
  for (const request of snapshot.requests) {
    if (!validRequest(request) || ids.has(request.requestId)) return false;
    ids.add(request.requestId);
  }
  return true;
}

/**
 * Derive an accessible, read-only moderator queue projection from one current,
 * authorized snapshot. Selection is an identity scoped to its board and lineage;
 * callers pass the returned selection back until the user explicitly selects a row.
 */
export function deriveRequestQueue({ access, snapshot, selectedStatus, selection } = {}) {
  if (access !== "moderator") {
    return unavailable(access === "unavailable" ? "moderator-access-unavailable" : "moderator-access-required");
  }
  if (snapshot == null) return unavailable("snapshot-unavailable");
  if (!validSnapshot(snapshot)) return unavailable("invalid-snapshot");
  if (selectedStatus !== "all" && !STATUSES.includes(selectedStatus)) {
    return unavailable("invalid-filter");
  }

  const counts = { all: snapshot.requests.length, pending: 0, approved: 0, denied: 0 };
  for (const request of snapshot.requests) counts[request.status] += 1;

  const filtered = snapshot.requests
    .filter((request) => selectedStatus === "all" || request.status === selectedStatus)
    .slice()
    .sort((left, right) => Date.parse(left.requestedAt) - Date.parse(right.requestedAt)
      || (left.requestId < right.requestId ? -1 : left.requestId > right.requestId ? 1 : 0));
  const rows = filtered.map(({ requestId, displayName, status, requestedAt }) => ({
    requestId,
    displayName,
    status,
    requestedAt,
  }));

  let nextSelection = { state: "none" };
  let status;
  if (selection?.state === "selected" && typeof selection.requestId === "string") {
    const scoped = selection.boardId === snapshot.boardId && selection.lineageId === snapshot.lineageId;
    const row = scoped ? filtered.find((item) => item.requestId === selection.requestId) : undefined;
    if (row) {
      nextSelection = {
        state: "selected",
        requestId: row.requestId,
        boardId: snapshot.boardId,
        lineageId: snapshot.lineageId,
      };
    } else {
      nextSelection = { state: "not-visible" };
      status = "selection-not-visible";
    }
  }

  if (!status) {
    if (counts.all === 0) status = "empty-queue";
    else if (filtered.length === 0) status = "empty-filter";
    else status = "ready";
  }

  const selected = nextSelection.state === "selected"
    ? filtered.find((item) => item.requestId === nextSelection.requestId)
    : undefined;
  return {
    status,
    ...(status === "empty-queue" ? { emptyReason: "queue-empty" } : {}),
    ...(status === "empty-filter" ? { emptyReason: "filter-empty" } : {}),
    counts,
    rows,
    selection: nextSelection,
    actionableTarget: selected?.status === "pending" ? { requestId: selected.requestId } : null,
  };
}
