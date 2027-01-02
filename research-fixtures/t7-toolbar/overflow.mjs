/**
 * Partition measured toolbar actions without measuring labels or choosing a
 * viewport breakpoint. Widths and the available inline size use the same unit.
 */
export function partitionActions(actions, { availableWidth, triggerWidth, gap = 0 }) {
  if (!Array.isArray(actions)) throw new TypeError("actions must be an array");
  for (const [name, value] of Object.entries({ availableWidth, triggerWidth, gap })) {
    if (!Number.isFinite(value) || value < 0) throw new RangeError(`${name} must be a non-negative finite number`);
  }

  const ids = new Set();
  const eligible = actions.filter((action) => {
    if (!action || typeof action !== "object") throw new TypeError("each action must be an object");
    if (typeof action.id !== "string" || action.id.length === 0) throw new TypeError("each action needs a non-empty id");
    if (ids.has(action.id)) throw new RangeError(`duplicate action id: ${action.id}`);
    ids.add(action.id);
    if (typeof action.label !== "string") throw new TypeError(`action ${action.id} needs a string label`);
    if (!Number.isFinite(action.width) || action.width < 0) throw new RangeError(`action ${action.id} needs a non-negative finite width`);
    return action.eligible !== false;
  });

  if (eligible.length === 0) {
    return result([], [], false, false, "empty", availableWidth);
  }

  const allWidth = totalWidth(eligible, gap);
  if (allWidth <= availableWidth) {
    return result(eligible, [], false, false, "fit", allWidth);
  }

  if (availableWidth < triggerWidth) {
    // Keep the actions represented in the overflow result and explicitly tell
    // the caller that no trigger can expose them at this width.
    return result([], eligible, false, true, "insufficient-space", 0);
  }

  const visible = fitPrefix(eligible, availableWidth - triggerWidth - gap, gap);
  const overflow = eligible.slice(visible.length);
  const usedWidth = totalWidth(visible, gap) + (visible.length ? gap : 0) + triggerWidth;
  return result(visible, overflow, true, false, "overflow", usedWidth);
}

function totalWidth(actions, gap) {
  return actions.reduce((sum, action) => sum + action.width, 0) + Math.max(0, actions.length - 1) * gap;
}

function fitPrefix(actions, budget, gap) {
  const visible = [];
  let used = 0;
  for (const action of actions) {
    const next = used + (visible.length ? gap : 0) + action.width;
    if (next > budget) break;
    visible.push(action);
    used = next;
  }
  return visible;
}

function result(visible, overflow, triggerVisible, needsAlternateAccess, status, usedWidth) {
  return { visible, overflow, triggerVisible, needsAlternateAccess, status, usedWidth };
}

/** A small state model for focus effects around partition changes and the menu. */
export function createToolbarController(actions, layout, focusId = "toolbar") {
  let currentActions = actions;
  let partition = partitionActions(actions, layout);
  let focus = focusId;
  let menuOpen = false;
  let returnFocus = "trigger";

  const api = {
    get state() {
      return { ...partition, menuOpen, focusId: focus };
    },
    update(nextActions, nextLayout) {
      const oldActions = currentActions;
      const oldFocusAction = oldActions.find((action) => action.id === focus);
      currentActions = nextActions;
      partition = partitionActions(nextActions, nextLayout);
      const visibleIds = new Set(partition.visible.map((action) => action.id));
      const overflowIds = new Set(partition.overflow.map((action) => action.id));

      if (menuOpen) {
        if (overflowIds.has(focus)) return api.state;
        if (partition.overflow.length) {
          focus = partition.overflow[0].id;
        } else {
          menuOpen = false;
          focus = partition.triggerVisible ? "trigger" : (partition.visible[0]?.id ?? "toolbar");
        }
      } else if (oldFocusAction && (overflowIds.has(focus) || !nextActions.some((action) => action.id === focus && action.eligible !== false))) {
        focus = partition.triggerVisible ? "trigger" : (partition.visible[0]?.id ?? "toolbar");
      } else if (focus === "trigger" && !partition.triggerVisible) {
        focus = partition.visible[0]?.id ?? "toolbar";
      } else if (focus !== "toolbar" && !visibleIds.has(focus) && !overflowIds.has(focus)) {
        focus = partition.triggerVisible ? "trigger" : (partition.visible[0]?.id ?? "toolbar");
      }
      return api.state;
    },
    open() {
      if (!partition.triggerVisible) return api.state;
      menuOpen = true;
      returnFocus = focus === "trigger" ? "trigger" : (partition.visible.some((action) => action.id === focus) ? focus : "trigger");
      focus = partition.overflow[0]?.id ?? "overflow-menu";
      return api.state;
    },
    close() {
      if (!menuOpen) return api.state;
      menuOpen = false;
      const visibleIds = new Set(partition.visible.map((action) => action.id));
      focus = visibleIds.has(returnFocus) ? returnFocus : (partition.triggerVisible ? "trigger" : (partition.visible[0]?.id ?? "toolbar"));
      return api.state;
    },
  };
  return api;
}
