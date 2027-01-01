/**
 * Preview select-all or inversion over a caller-supplied visible semantic
 * outline subset. Filtering or collapsing a readable object preserves its
 * selection. Only visible, readable objects appear in `items`, and only
 * those marked `eligible` participate in the action.
 * Focus and anchor are reconciled independently from selection.
 *
 * A scope is an opaque snapshot key supplied by the caller. A refresh or
 * permission transition must change it before invoking this helper. A stale
 * action is cancelled and can only reconcile identifiers no longer readable.
 * This module performs no authorization, shortcuts, or document edits.
 *
 * @param {{focusId:string|null, selectedIds:string[], anchorId:string|null}} current
 * @param {Array<{id:string, readable?:boolean, eligible?:boolean, visible?:boolean}>} objects
 * @param {{type:"all"|"invert", scope:unknown}} action
 * @param {{scope:unknown}} view
 */
export function previewOutlineSelection(current, objects, action, view) {
  const invalid = () => ({
    status: "invalid",
    state: { focusId: null, selectedIds: [], anchorId: null },
    items: [],
    selectedCount: 0,
    announcement: "",
  });
  if (!Array.isArray(objects) || !Array.isArray(current?.selectedIds)) return invalid();

  const ids = new Set();
  for (const object of objects) {
    if (
      object === null || typeof object !== "object" ||
      typeof object.id !== "string" || object.id.length === 0 || ids.has(object.id) ||
      (object.readable !== undefined && typeof object.readable !== "boolean") ||
      (object.eligible !== undefined && typeof object.eligible !== "boolean") ||
      (object.visible !== undefined && typeof object.visible !== "boolean")
    ) return invalid();
    ids.add(object.id);
  }

  const readable = objects.filter((object) => object.readable !== false);
  const readableIds = new Set(readable.map(({ id }) => id));
  const visible = readable.filter((object) => object.visible !== false);
  const eligible = new Set(visible
    .filter((object) => object.eligible === true)
    .map(({ id }) => id));
  const originalSelected = [...new Set(current.selectedIds.filter((id) => typeof id === "string"))];
  const selected = new Set(originalSelected.filter((id) => readableIds.has(id)));
  const focusId = readableIds.has(current.focusId) ? current.focusId : null;
  const anchorId = readableIds.has(current.anchorId) ? current.anchorId : null;

  const scopeMatches = view !== null && typeof view === "object" &&
    action !== null && typeof action === "object" && Object.hasOwn(action, "scope") &&
    Object.hasOwn(view, "scope") && Object.is(action.scope, view.scope);
  const type = scopeMatches ? action.type : null;
  const validAction = type === "all" || type === "invert";
  if (validAction) {
    for (const id of eligible) {
      if (type === "invert" && selected.has(id)) selected.delete(id);
      else selected.add(id);
    }
  }

  const selectedIds = readable.filter(({ id }) => selected.has(id)).map(({ id }) => id);
  const changed = originalSelected.length !== selectedIds.length ||
    originalSelected.some((id) => !selected.has(id));
  return {
    status: validAction ? "updated" : scopeMatches ? "invalid" : "stale",
    state: {
      focusId,
      selectedIds,
      anchorId: selectedIds.length > 0 ? anchorId : null,
    },
    items: visible.map(({ id }) => ({
      id,
      eligible: eligible.has(id),
      selected: selected.has(id),
    })),
    selectedCount: selectedIds.length,
    announcement: validAction && changed
      ? `${selectedIds.length} ${selectedIds.length === 1 ? "object" : "objects"} selected`
      : "",
  };
}
