const INVENTORY_KINDS = new Set(["viewer", "editor"]);

function validateActions(actions) {
  if (!Array.isArray(actions)) throw new TypeError("actions must be an array");
  const ids = new Set();
  return actions.map((action) => {
    if (!action || typeof action !== "object") throw new TypeError("each action must be an object");
    for (const key of ["id", "group", "groupLabel", "label", "shortcut"]) {
      if (typeof action[key] !== "string" || !action[key].trim()) {
        throw new TypeError(`action ${key} must be a nonempty string`);
      }
    }
    if (ids.has(action.id)) throw new TypeError(`duplicate action id: ${action.id}`);
    ids.add(action.id);
    if (action.equivalent !== undefined && action.equivalent !== null && typeof action.equivalent !== "string") {
      throw new TypeError("equivalent must be a string, null, or omitted");
    }
    return Object.freeze({ ...action });
  });
}

/**
 * Create a caller-inventory-backed, presentation-only shortcut help model.
 * It never installs key listeners or assigns platform-specific bindings.
 */
export function createAccessibleShortcutHelp({
  inventories,
  opener,
  fallbackFocus,
  title = "Keyboard help",
} = {}) {
  if (!inventories || typeof inventories !== "object") throw new TypeError("inventories are required");
  const actionsByKind = new Map();
  for (const kind of INVENTORY_KINDS) actionsByKind.set(kind, validateActions(inventories[kind] ?? []));

  let kind = "viewer";
  let query = "";
  let focusedActionId = null;
  let focusAnchorId = null;
  let open = false;

  function filteredActions() {
    const needle = query.trim().toLocaleLowerCase();
    return actionsByKind.get(kind).filter((action) => {
      if (!needle) return true;
      return [action.label, action.shortcut, action.groupLabel, action.equivalent ?? ""]
        .some((value) => value.toLocaleLowerCase().includes(needle));
    });
  }

  function reconcileFocus() {
    const visible = filteredActions();
    if (visible.some((action) => action.id === focusAnchorId)) focusedActionId = focusAnchorId;
    else if (!visible.some((action) => action.id === focusedActionId)) focusedActionId = visible[0]?.id ?? null;
    if (focusAnchorId === null && focusedActionId !== null) focusAnchorId = focusedActionId;
  }

  function snapshot() {
    const grouped = new Map();
    for (const action of filteredActions()) {
      if (!grouped.has(action.group)) grouped.set(action.group, { id: action.group, label: action.groupLabel, actions: [] });
      grouped.get(action.group).actions.push({
        id: action.id,
        label: action.label,
        shortcut: action.shortcut,
        equivalent: action.equivalent ?? "Unavailable",
        equivalentAvailable: typeof action.equivalent === "string" && action.equivalent.trim().length > 0,
        focused: action.id === focusedActionId,
      });
    }
    return Object.freeze({
      role: "dialog",
      ariaModal: true,
      title,
      open,
      inventory: kind,
      query,
      groups: [...grouped.values()].map((group) => Object.freeze({ ...group, actions: Object.freeze(group.actions) })),
      focusedActionId,
      emptyMessage: grouped.size ? null : "No matching commands.",
    });
  }

  return Object.freeze({
    open() {
      open = true;
      query = "";
      reconcileFocus();
      return snapshot();
    },
    setSearch(value) {
      query = String(value ?? "");
      reconcileFocus();
      return snapshot();
    },
    clearSearch() {
      query = "";
      reconcileFocus();
      return snapshot();
    },
    setInventory(nextKind) {
      if (!INVENTORY_KINDS.has(nextKind)) throw new TypeError("inventory must be viewer or editor");
      kind = nextKind;
      reconcileFocus();
      return snapshot();
    },
    replaceInventory(nextKind, actions) {
      if (!INVENTORY_KINDS.has(nextKind)) throw new TypeError("inventory must be viewer or editor");
      actionsByKind.set(nextKind, validateActions(actions));
      if (kind === nextKind) reconcileFocus();
      return snapshot();
    },
    focusAction(id) {
      if (filteredActions().some((action) => action.id === id)) focusedActionId = focusAnchorId = id;
      return snapshot();
    },
    dismiss() {
      open = false;
      if (opener?.isConnected) opener.focus();
      else if (fallbackFocus?.isConnected) fallbackFocus.focus();
      return snapshot();
    },
    snapshot,
  });
}
