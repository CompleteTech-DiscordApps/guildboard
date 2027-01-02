/**
 * Project flat authorized selection through a supplied semantic tree. Hidden
 * selections are retained only while their IDs remain in the authorized input.
 * This synthetic helper has no scene or editing side effects.
 */
export function projectBranchSelection({ boardId, authorizedIds, tree, state = {}, action = null } = {}) {
  const blank = (status = "invalid") => ({
    status,
    state: { boardId: typeof boardId === "string" ? boardId : null, focusId: null, selectedIds: [], collapsedIds: [] },
    visibleIds: [],
    visibleSelectedIds: [],
    hiddenSelectedIds: [],
    selectedCount: 0,
    visibleSelectedCount: 0,
    announcement: "",
  });

  if (typeof boardId !== "string" || boardId.length === 0 || !Array.isArray(authorizedIds) ||
    !Array.isArray(tree) || !Array.isArray(state.selectedIds ?? [])) return blank();
  if (state.boardId !== undefined && state.boardId !== boardId) return blank("reset");

  const authorized = new Set();
  for (const id of authorizedIds) {
    if (typeof id !== "string" || id.length === 0 || authorized.has(id)) return blank();
    authorized.add(id);
  }

  const byId = new Map();
  for (const node of tree) {
    if (!node || typeof node !== "object" || typeof node.id !== "string" || !node.id ||
      (node.parentId !== null && node.parentId !== undefined &&
        (typeof node.parentId !== "string" || !node.parentId)) ||
      (node.collapsed !== undefined && typeof node.collapsed !== "boolean") || byId.has(node.id)) return blank();
    byId.set(node.id, { id: node.id, parentId: node.parentId ?? null, collapsed: node.collapsed === true });
  }

  // Validate parent links and cycles, including entries excluded by current authorization.
  for (const node of byId.values()) {
    if (node.parentId !== null && !byId.has(node.parentId)) return blank();
    const visited = new Set([node.id]);
    let parentId = node.parentId;
    while (parentId !== null) {
      if (visited.has(parentId)) return blank();
      visited.add(parentId);
      parentId = byId.get(parentId).parentId;
    }
  }

  const requestedCollapsed = new Set();
  for (const id of Array.isArray(state.collapsedIds) ? state.collapsedIds : []) {
    if (typeof id !== "string") return blank();
    if (authorized.has(id) && byId.has(id)) requestedCollapsed.add(id);
  }
  for (const node of byId.values()) if (node.collapsed && authorized.has(node.id)) requestedCollapsed.add(node.id);

  let collapsedIds = requestedCollapsed;
  let actionValid = true;
  let foldChanged = false;
  if (action !== null) {
    if (!action || typeof action !== "object" || !["collapse", "expand"].includes(action.type) ||
      typeof action.id !== "string" || !authorized.has(action.id) || !byId.has(action.id)) {
      actionValid = false;
    } else {
      const target = byId.get(action.id);
      const hasAuthorizedChild = [...byId.values()].some((node) => node.parentId === target.id && authorized.has(node.id));
      if (action.type === "collapse" && !hasAuthorizedChild) actionValid = false;
      else {
        collapsedIds = new Set(requestedCollapsed);
        if (action.type === "collapse") {
          foldChanged = !collapsedIds.has(action.id);
          collapsedIds.add(action.id);
        } else {
          foldChanged = collapsedIds.has(action.id);
          collapsedIds.delete(action.id);
        }
      }
    }
  }

  const hiddenByFold = (id) => {
    let parentId = byId.get(id)?.parentId;
    while (parentId !== null && parentId !== undefined) {
      if (collapsedIds.has(parentId)) return true;
      parentId = byId.get(parentId)?.parentId ?? null;
    }
    return false;
  };
  const visibleIds = [];
  for (const node of tree) {
    if (!authorized.has(node.id) || hiddenByFold(node.id)) continue;
    let parentId = node.parentId;
    let authorizedPath = true;
    while (parentId !== null) {
      if (!authorized.has(parentId)) authorizedPath = false;
      parentId = byId.get(parentId).parentId;
    }
    if (authorizedPath) visibleIds.push(node.id);
  }
  const visible = new Set(visibleIds);
  const selectedIds = [...new Set((state.selectedIds ?? []).filter((id) => typeof id === "string" && authorized.has(id)))];
  const selected = new Set(selectedIds);
  const hiddenSelectedIds = selectedIds.filter((id) => !visible.has(id));
  const visibleSelectedIds = selectedIds.filter((id) => visible.has(id));
  const previousFocus = typeof state.focusId === "string" && authorized.has(state.focusId) && visible.has(state.focusId)
    ? state.focusId : null;
  let focusId = previousFocus;
  if (actionValid && action?.type === "collapse" && state.focusId && hiddenByFold(state.focusId)) focusId = action.id;
  if (!focusId && visibleIds.length) focusId = visibleSelectedIds[0] ?? visibleIds[0];

  const removedCount = Array.isArray(state.selectedIds) ? state.selectedIds.filter((id) => typeof id === "string" && !authorized.has(id)).length : 0;
  const changed = removedCount > 0 || selectedIds.length !== (state.selectedIds ?? []).length ||
    selectedIds.some((id, index) => id !== state.selectedIds[index]);
  const announcement = changed || foldChanged
    ? `${selectedIds.length} ${selectedIds.length === 1 ? "object" : "objects"} selected${hiddenSelectedIds.length ? `, ${hiddenSelectedIds.length} hidden by collapsed branches` : ""}`
    : "";

  return {
    status: actionValid ? "updated" : "invalid",
    state: { boardId, focusId, selectedIds, collapsedIds: [...collapsedIds].filter((id) => authorized.has(id) && byId.has(id)) },
    visibleIds,
    visibleSelectedIds,
    hiddenSelectedIds,
    selectedCount: selected.size,
    visibleSelectedCount: visibleSelectedIds.length,
    announcement,
  };
}
