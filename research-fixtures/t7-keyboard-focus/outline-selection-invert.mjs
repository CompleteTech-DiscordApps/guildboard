/**
 * Preview select-all or inversion over a caller-supplied visible semantic
 * outline subset. `readable` describes the current authorized projection;
 * `eligible` marks the action's subset and never implies authorization.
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

  const readable = new Set(objects
    .filter((object) => object.readable !== false && object.visible !== false)
    .map(({ id }) => id));
  const eligible = new Set(objects
    .filter((object) => object.readable !== false && object.visible !== false && object.eligible === true)
    .map(({ id }) => id));
  const originalSelected = [...new Set(current.selectedIds.filter((id) => typeof id === "string"))];
  const selected = new Set(originalSelected.filter((id) => readable.has(id)));
  let focusId = typeof current.focusId === "string" && readable.has(current.focusId) ? current.focusId : null;
  let anchorId = typeof current.anchorId === "string" && readable.has(current.anchorId) ? current.anchorId : null;

  const scopeMatches = view !== null && typeof view === "object" &&
    action !== null && typeof action === "object" && Object.hasOwn(action, "scope") &&
    Object.hasOwn(view, "scope") && Object.is(action.scope, view.scope);
  const validAction = scopeMatches && ["all", "invert"].includes(action.type);
  if (!validAction) {
    const selectedIds = objects.filter(({ id }) => selected.has(id)).map(({ id }) => id);
    const state = {
      focusId,
      selectedIds,
      anchorId: selectedIds.length > 0 ? anchorId : null,
    };
    return {
      status: scopeMatches ? "invalid" : "stale",
      state,
      items: objects.filter(({ id }) => readable.has(id)).map(({ id }) => ({
        id,
        eligible: eligible.has(id),
        selected: selected.has(id),
      })),
      selectedCount: selectedIds.length,
      announcement: "",
    };
  }

  if (action.type === "all") {
    for (const id of eligible) selected.add(id);
  } else {
    for (const id of eligible) {
      if (selected.has(id)) selected.delete(id);
      else selected.add(id);
    }
  }

  const selectedIds = objects.filter(({ id }) => readable.has(id) && selected.has(id)).map(({ id }) => id);
  const changed = originalSelected.length !== selectedIds.length ||
    originalSelected.some((id) => !selected.has(id));
  return {
    status: "updated",
    state: {
      focusId,
      selectedIds,
      anchorId: selectedIds.length > 0 ? anchorId : null,
    },
    items: objects.filter(({ id }) => readable.has(id)).map(({ id }) => ({
      id,
      eligible: eligible.has(id),
      selected: selected.has(id),
    })),
    selectedCount: selectedIds.length,
    announcement: changed
      ? `${selectedIds.length} ${selectedIds.length === 1 ? "object" : "objects"} selected`
      : "",
  };
}
