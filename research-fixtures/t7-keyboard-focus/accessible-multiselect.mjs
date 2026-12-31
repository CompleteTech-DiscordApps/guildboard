/**
 * Update keyboard focus, object selection, and range anchor independently.
 * Objects are supplied in the semantic outline's current order. Only visible
 * objects participate in ranges or the accessible selected-state projection.
 * This fixture helper has no canvas, permission, or editing behavior.
 *
 * @param {{focusId: string|null, selectedIds: string[], anchorId: string|null}} current
 * @param {Array<{id: string, visible?: boolean}>} objects
 * @param {{type: "focus"|"extend"|"toggle"|"collapse", id: string}} action
 * @returns {{status: "updated"|"invalid", state: {focusId: string|null, selectedIds: string[], anchorId: string|null}, items: Array<{id:string, visible:boolean, selected:boolean}>, selectedStates: Record<string,boolean>, selectedCount:number, announcement:string}}
 */
export function updateAccessibleSelection(current, objects, action) {
  const emptyResult = (status = "updated") => ({
    status,
    state: { focusId: null, selectedIds: [], anchorId: null },
    items: [],
    selectedStates: {},
    selectedCount: 0,
    announcement: "",
  });

  if (!Array.isArray(objects) || !Array.isArray(current?.selectedIds)) return emptyResult("invalid");
  const ids = new Set();
  for (const object of objects) {
    if (
      object === null || typeof object !== "object" ||
      typeof object.id !== "string" || object.id.length === 0 || ids.has(object.id) ||
      (object.visible !== undefined && typeof object.visible !== "boolean")
    ) return emptyResult("invalid");
    ids.add(object.id);
  }

  const ordered = objects.filter((object) => object.visible !== false);
  const visibleIds = new Set(ordered.map(({ id }) => id));
  const originalSelected = [...new Set(current.selectedIds.filter((id) => typeof id === "string"))];
  const previousSelected = originalSelected.filter((id) => visibleIds.has(id));
  const selected = new Set(previousSelected);
  let focusId = typeof current.focusId === "string" && visibleIds.has(current.focusId) ? current.focusId : null;
  let anchorId = typeof current.anchorId === "string" && visibleIds.has(current.anchorId) ? current.anchorId : null;
  let valid = action !== null && typeof action === "object" &&
    ["focus", "extend", "toggle", "collapse"].includes(action.type) &&
    typeof action.id === "string" && visibleIds.has(action.id);

  if (valid) {
    focusId = action.id;
    if (action.type === "extend") {
      const anchor = anchorId && selected.has(anchorId) ? anchorId :
        (current.focusId && visibleIds.has(current.focusId) ? current.focusId : action.id);
      const start = ordered.findIndex(({ id }) => id === anchor);
      const end = ordered.findIndex(({ id }) => id === action.id);
      selected.clear();
      for (let index = Math.min(start, end); index <= Math.max(start, end); index += 1) {
        selected.add(ordered[index].id);
      }
      anchorId = anchor;
    } else if (action.type === "toggle") {
      if (selected.has(action.id)) selected.delete(action.id);
      else selected.add(action.id);
      anchorId = action.id;
    } else if (action.type === "collapse") {
      selected.clear();
      selected.add(action.id);
      anchorId = action.id;
    }
  }

  const selectedIds = ordered.filter(({ id }) => selected.has(id)).map(({ id }) => id);
  const sameSelection = originalSelected.length === selectedIds.length &&
    originalSelected.every((id) => selected.has(id));
  const announcement = sameSelection ? "" : `${selectedIds.length} ${selectedIds.length === 1 ? "object" : "objects"} selected`;
  const projectedItems = ordered.map(({ id }) => ({ id, visible: true, selected: selected.has(id) }));
  return {
    status: valid ? "updated" : "invalid",
    state: { focusId, selectedIds, anchorId: selectedIds.length ? anchorId : null },
    items: projectedItems,
    selectedStates: Object.fromEntries(projectedItems.map(({ id, selected: isSelected }) => [id, isSelected])),
    selectedCount: selectedIds.length,
    announcement,
  };
}
