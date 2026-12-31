const MAX_ROWS = 10000;

function unavailable(reason) {
  return { status: "unavailable", reason };
}

function validRows(rows) {
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) return false;
  const ids = new Set();
  for (const row of rows) {
    if (
      row === null || typeof row !== "object" || Array.isArray(row) ||
      typeof row.id !== "string" || row.id.length === 0 || ids.has(row.id) ||
      typeof row.boardId !== "string" || row.boardId.length === 0 ||
      typeof row.label !== "string" || row.label.trim().length === 0 ||
      (row.parentId !== null && typeof row.parentId !== "string") ||
      row.readable !== true
    ) return false;
    ids.add(row.id);
  }
  return true;
}

function resolvePath(boardId, rows, focusedObjectId) {
  if (!validRows(rows)) return unavailable("invalid-observations");
  if (typeof boardId !== "string" || boardId.length === 0 || typeof focusedObjectId !== "string") {
    return unavailable("invalid-request");
  }

  const scoped = new Map(rows.filter((row) => row.boardId === boardId).map((row) => [row.id, row]));
  let row = scoped.get(focusedObjectId);
  if (!row) return unavailable("focused-object-unavailable");

  const reversePath = [];
  const seen = new Set();
  while (row) {
    if (seen.has(row.id)) return unavailable("cycle");
    seen.add(row.id);
    reversePath.push({ id: row.id, label: row.label.trim() });
    if (row.parentId === null) break;
    row = scoped.get(row.parentId);
    if (!row) return unavailable("ancestor-unavailable");
  }
  return { status: "ready", path: reversePath.reverse() };
}

function present(path, activeId, expanded, maxVisible, boardId) {
  const originId = path[path.length - 1].id;
  let visible = expanded || path.length <= maxVisible
    ? path
    : [path[0], { id: null, label: "Show middle", expandable: true }, ...path.slice(-(maxVisible - 2))];
  if (!visible.some((item) => item.id === activeId)) {
    expanded = true;
    visible = path;
  }
  const activeIndex = visible.findIndex((item) => item.id === activeId);
  return {
    status: "ready",
    path,
    visible,
    originId,
    activeId,
    activeIndex,
    expanded,
    boardId,
    maxVisible,
  };
}

/**
 * Resolve a fresh, board-scoped trail from currently authorized row observations.
 * IDs are stable navigation identity; labels are always taken from this call's
 * observations. Missing or unreadable ancestors make the whole trail unavailable.
 */
export function createOutlineLocationTrail({ boardId, rows, focusedObjectId, maxVisible = 4 } = {}) {
  if (!Number.isInteger(maxVisible) || maxVisible < 3 || maxVisible > 20) {
    return unavailable("invalid-presentation");
  }
  const resolved = resolvePath(boardId, rows, focusedObjectId);
  if (resolved.status !== "ready") return resolved;
  return present(resolved.path, focusedObjectId, false, maxVisible, boardId);
}

/** Re-resolve before every transition so stale labels and lost access are withdrawn. */
export function transitionOutlineLocationTrail(state, rows, action) {
  if (state === null || typeof state !== "object" || state.status !== "ready") {
    return unavailable("invalid-state");
  }
  const scopedBoardId = state.boardId;
  const focusedObjectId = state.originId;
  if (typeof scopedBoardId !== "string" || typeof focusedObjectId !== "string") {
    return unavailable("invalid-state");
  }
  const resolved = resolvePath(scopedBoardId, rows, focusedObjectId);
  if (resolved.status !== "ready") return resolved;
  if (!action || !["expand", "collapse", "next", "previous", "origin"].includes(action.type)) {
    return unavailable("invalid-action");
  }

  const path = resolved.path;
  const currentId = path.some((item) => item.id === state.activeId) ? state.activeId : focusedObjectId;
  let activeId = currentId;
  let expanded = state.expanded === true;
  if (action.type === "expand") expanded = true;
  if (action.type === "collapse") expanded = false;
  if (action.type === "origin") activeId = focusedObjectId;
  if (action.type === "next" || action.type === "previous") {
    const index = path.findIndex((item) => item.id === currentId);
    const next = index + (action.type === "next" ? 1 : -1);
    if (next >= 0 && next < path.length) activeId = path[next].id;
  }
  return present(path, activeId, expanded, state.maxVisible ?? 4, scopedBoardId);
}
