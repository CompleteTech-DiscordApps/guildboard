function validIds(ids) {
  if (!Array.isArray(ids)) return null;
  const seen = new Set();
  for (const id of ids) {
    if (typeof id !== "string" || id.length === 0 || seen.has(id)) return null;
    seen.add(id);
  }
  return ids.slice();
}

function validCapacity(capacity) {
  return Number.isSafeInteger(capacity) && capacity > 0 ? capacity : null;
}

function windowStart(index, total, capacity) {
  return Math.min(Math.max(0, index - Math.floor(capacity / 2)), Math.max(0, total - capacity));
}

function emptyState(sceneId, capacity, sequence = 0) {
  return {
    authorized: false,
    sceneId: typeof sceneId === "string" ? sceneId : "",
    ids: [],
    capacity: validCapacity(capacity) ?? 1,
    start: 0,
    focusId: null,
    pendingFocus: null,
    sequence,
  };
}

/**
 * Build a bounded outline navigation model from an already-authorized ordered
 * ID list. This model does not perform selection, search, rendering, or DOM
 * focus; callers request DOM focus only after confirmMounted accepts a token.
 * When an update removes the focused ID, focus follows its previous order to
 * the nearest surviving successor, then predecessor, as in
 * reconcileOutlineFocus. If none of the previous IDs survive, it starts at the
 * first ID in the new order.
 *
 * @param {{ids: string[], capacity: number, focusId?: string|null, sceneId: string, authorized?: boolean}} input
 */
export function createWindowedOutline(input) {
  const ids = validIds(input?.ids);
  const capacity = validCapacity(input?.capacity);
  if (input?.authorized === false || !ids || !capacity || typeof input?.sceneId !== "string" || !input.sceneId) {
    return emptyState(input?.sceneId, input?.capacity);
  }

  const focusId = ids.includes(input.focusId) ? input.focusId : (ids[0] ?? null);
  const index = focusId === null ? 0 : ids.indexOf(focusId);
  return {
    authorized: true,
    sceneId: input.sceneId,
    ids,
    capacity,
    start: windowStart(index, ids.length, capacity),
    focusId,
    pendingFocus: null,
    sequence: 0,
  };
}

/** Return the visible slice, one-based absolute positions, and total size. */
export function describeOutlineWindow(state) {
  if (state?.authorized !== true || !Array.isArray(state.ids)) {
    return { ids: [], positions: [], total: 0, start: 0, end: 0, focusId: null };
  }
  const start = Math.max(0, Math.min(state.start, Math.max(0, state.ids.length - state.capacity)));
  const ids = state.ids.slice(start, start + state.capacity);
  return {
    ids,
    positions: ids.map((id, offset) => ({ id, position: start + offset + 1 })),
    total: state.ids.length,
    start,
    end: start + ids.length,
    focusId: state.focusId,
  };
}

/** Move one visible page or jump to an endpoint, returning a mount token. */
export function moveOutline(state, action) {
  if (state?.authorized !== true || !Array.isArray(state.ids)) return { ...emptyState(state?.sceneId, state?.capacity, (state?.sequence ?? 0) + 1), request: null };

  const sequence = state.sequence + 1;
  const originId = state.pendingFocus?.id ?? state.focusId;
  const originIndex = originId === null ? -1 : state.ids.indexOf(originId);
  let targetIndex;
  if (action === "first") targetIndex = state.ids.length ? 0 : -1;
  else if (action === "last") targetIndex = state.ids.length - 1;
  else if (action === "next") targetIndex = Math.min(state.ids.length - 1, originIndex + state.capacity);
  else if (action === "previous") targetIndex = Math.max(0, originIndex - state.capacity);
  else targetIndex = -1;

  if (targetIndex < 0 || targetIndex >= state.ids.length) {
    return { ...state, sequence, pendingFocus: null, request: null };
  }

  const id = state.ids[targetIndex];
  const start = targetIndex < state.start || targetIndex >= state.start + state.capacity
    ? Math.min(targetIndex, Math.max(0, state.ids.length - state.capacity))
    : state.start;
  if (id === state.focusId && state.pendingFocus === null) {
    return { ...state, start, sequence, pendingFocus: null, request: null };
  }

  const request = { sequence, sceneId: state.sceneId, id };
  return { ...state, start, sequence, pendingFocus: request, request };
}

/** Commit focus only for the exact, still-current mounted target token. */
export function confirmMounted(state, token) {
  const pending = state?.pendingFocus;
  if (!pending || token?.sequence !== pending.sequence || token?.sceneId !== pending.sceneId ||
    token?.id !== pending.id || state.sceneId !== pending.sceneId || state.authorized !== true ||
    !state.ids.includes(pending.id)) return state;
  return { ...state, focusId: pending.id, pendingFocus: null };
}

/** Reconcile a new authorized snapshot or capacity; scene changes reset focus. */
export function replaceOutline(state, input) {
  const sequence = (state?.sequence ?? 0) + 1;
  if (input?.authorized === false) return emptyState(input?.sceneId ?? state?.sceneId, input?.capacity ?? state?.capacity, sequence);

  const ids = validIds(input?.ids);
  const capacity = validCapacity(input?.capacity);
  const sceneId = input?.sceneId;
  if (!ids || !capacity || typeof sceneId !== "string" || !sceneId) return emptyState(sceneId, capacity, sequence);

  const sameScene = state?.authorized === true && state.sceneId === sceneId;
  let focusId = null;
  if (sameScene && state.focusId !== null && ids.includes(state.focusId)) {
    focusId = state.focusId;
  } else if (sameScene && state.focusId !== null && ids.length > 0) {
    const previousIndex = state.ids.indexOf(state.focusId);
    const nextIds = new Set(ids);
    for (let index = previousIndex + 1; index < state.ids.length; index += 1) {
      if (nextIds.has(state.ids[index])) {
        focusId = state.ids[index];
        break;
      }
    }
    for (let index = previousIndex - 1; focusId === null && index >= 0; index -= 1) {
      if (nextIds.has(state.ids[index])) {
        focusId = state.ids[index];
      }
    }
    if (focusId === null) focusId = ids[0];
  } else {
    focusId = ids[0] ?? null;
  }

  const index = focusId === null ? 0 : ids.indexOf(focusId);
  return {
    authorized: true,
    sceneId,
    ids,
    capacity,
    start: windowStart(index, ids.length, capacity),
    focusId,
    pendingFocus: null,
    sequence,
  };
}
