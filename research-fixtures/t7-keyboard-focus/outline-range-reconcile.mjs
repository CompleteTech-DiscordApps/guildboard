import { updateAccessibleSelection } from "./accessible-multiselect.mjs";

function visibleIds(objects) {
  return objects.filter((object) => object.visible !== false).map(({ id }) => id);
}

function rangeIds(orderedIds, anchorId, endpointId) {
  const start = orderedIds.indexOf(anchorId);
  const end = orderedIds.indexOf(endpointId);
  if (start < 0 || end < 0) return null;
  return orderedIds.slice(Math.min(start, end), Math.max(start, end) + 1);
}

/** Start a range gesture with an immutable ordered and visibility snapshot. */
export function beginAccessibleRangeGesture(current, objects, scopeId = null) {
  if (!Array.isArray(objects)) return { status: "invalid", state: current, gesture: null };
  const visible = visibleIds(objects);
  const focusId = visible.includes(current?.focusId) ? current.focusId : visible[0];
  const projected = focusId === undefined
    ? updateAccessibleSelection(current, objects, { type: "focus", id: "" })
    : updateAccessibleSelection(current, objects, { type: "focus", id: focusId });
  if (projected.status === "invalid" && objects.length > 0) {
    return { status: "invalid", state: projected.state, gesture: null };
  }
  // A focus-only state is a valid starting point for range selection. Keep the
  // fallback in the gesture snapshot; updateAccessibleSelection will establish
  // it as the selected anchor when the first extension is applied.
  const anchorId = projected.state.anchorId ?? projected.state.focusId;
  return {
    status: "started",
    state: projected.state,
    gesture: {
      orderedIds: objects.map(({ id }) => id),
      visibleIds: [...visible],
      anchorId,
      scopeId,
    },
  };
}

/** Cancel the current gesture. Starting another gesture takes a fresh snapshot. */
export function cancelAccessibleRangeGesture() {
  return null;
}

/**
 * Extend from the gesture's original anchor and order, reconciling against the
 * current visible outline before returning selection feedback. New objects can
 * never enter a range that began before they existed.
 */
export function extendAccessibleRangeGesture(gesture, current, objects, endpointId, scopeId = null) {
  if (!gesture || !Array.isArray(gesture.orderedIds) || !Array.isArray(objects)) {
    return { status: "invalid", state: current, addedIds: [], removedIds: [], changed: [] };
  }

  const focused = updateAccessibleSelection(current, objects, { type: "focus", id: endpointId });
  if (focused.status === "invalid") {
    return { status: "invalid", state: focused.state, addedIds: [], removedIds: [], changed: [] };
  }

  const nowVisible = visibleIds(objects);
  if (gesture.scopeId !== scopeId) {
    const state = { ...focused.state, selectedIds: [], anchorId: null };
    return {
      status: "reanchor-required",
      state,
      addedIds: [],
      removedIds: [...new Set(current?.selectedIds ?? [])].filter((id) => nowVisible.includes(id)),
      changed: ["scope-changed"],
      gesture: null,
    };
  }
  const nowSet = new Set(nowVisible);
  const oldVisible = gesture.visibleIds;
  const oldSet = new Set(oldVisible);
  const reordered = oldVisible.filter((id) => nowSet.has(id)).join("\0") !==
    nowVisible.filter((id) => oldSet.has(id)).join("\0");
  const inserted = nowVisible.filter((id) => !oldSet.has(id));
  const visibilityChanged = oldVisible.some((id) => !nowSet.has(id)) ||
    nowVisible.some((id) => !oldSet.has(id));
  const changed = [
    ...(reordered ? ["reordered"] : []),
    ...(inserted.length ? ["inserted"] : []),
    ...(visibilityChanged ? ["visibility-changed"] : []),
  ];

  const oldAnchorVisible = gesture.anchorId !== null && nowSet.has(gesture.anchorId);
  let next;
  let nextGesture = gesture;
  let status = changed.length ? "outline-changed" : "updated";
  if (!oldAnchorVisible) {
    next = { state: { ...focused.state, anchorId: null } };
    status = "reanchor-required";
    nextGesture = null;
  } else {
    if (!rangeIds(gesture.visibleIds, gesture.anchorId, endpointId)) {
      return { status: "endpoint-unavailable", state: focused.state, addedIds: [], removedIds: [], changed };
    }
    const snapshotExtension = updateAccessibleSelection(
      { focusId: endpointId, selectedIds: [gesture.anchorId], anchorId: gesture.anchorId },
      gesture.visibleIds.map((id) => ({ id })),
      { type: "extend", id: endpointId },
    );
    // Project the snapshot range onto the current outline. This removes hidden
    // or deleted objects while preserving original gesture ordering semantics.
    next = updateAccessibleSelection(
      { ...focused.state, selectedIds: snapshotExtension.state.selectedIds, anchorId: gesture.anchorId },
      objects,
      { type: "focus", id: endpointId },
    );
  }

  const before = new Set(current?.selectedIds ?? []);
  const after = new Set(next.state.selectedIds);
  const addedIds = next.state.selectedIds.filter((id) => !before.has(id));
  const removedIds = [...before].filter((id) => nowSet.has(id) && !after.has(id));
  return { status, state: next.state, addedIds, removedIds, changed, gesture: nextGesture };
}
