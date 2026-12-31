// Synthetic rectangle trace only. Callback order is observable; callback origin is not.
const DEFAULT_MAX_ENTRIES = 200;
const DEFAULT_MAX_ELEMENTS = 100;

function project(elements, maxElements) {
  const length = Array.isArray(elements) ? elements.length : undefined;
  if (!Number.isInteger(length) || length < 0 || length > maxElements) {
    throw new RangeError(`elements must be an array of at most ${maxElements}`);
  }
  const projected = [];
  const ids = new Set();
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(elements, index)) throw new TypeError('elements must be a dense array');
    const element = elements[index];
    if (element === null || typeof element !== 'object' || Array.isArray(element)) {
      throw new TypeError('each element must be an object');
    }
    const {id, type, x, y, width, height} = element;
    if (typeof id !== 'string' || type !== 'rectangle') {
      throw new TypeError('only identified synthetic rectangles are supported');
    }
    if (ids.has(id)) throw new TypeError('element IDs must be unique');
    ids.add(id);
    if (![x, y, width, height].every(Number.isFinite)) {
      throw new TypeError('rectangle geometry must contain finite numbers');
    }
    const isDeleted = 'isDeleted' in element ? element.isDeleted : false;
    if (typeof isDeleted !== 'boolean') {
      throw new TypeError('isDeleted must be a boolean when present');
    }
    projected.push({id, type, x, y, width, height, isDeleted});
  }
  if (elements.length !== length) throw new TypeError('batch length changed during projection');
  return projected;
}

function changedIds(before, after) {
  const left = new Map(before.map(element => [element.id, element]));
  const right = new Map(after.map(element => [element.id, element]));
  const ids = new Set([...left.keys(), ...right.keys()]);
  return [...ids].filter(id => JSON.stringify(left.get(id)) !== JSON.stringify(right.get(id))).sort();
}

function deletedIds(scene, ids) {
  const byId = new Map(scene.map(element => [element.id, element]));
  return ids.filter(id => !byId.has(id) || byId.get(id).isDeleted);
}

export function createGestureObserver(initialElements, {
  maxEntries = DEFAULT_MAX_ENTRIES,
  maxElements = DEFAULT_MAX_ELEMENTS,
  maxGestureIds = maxElements,
} = {}) {
  if (!Number.isInteger(maxEntries) || maxEntries < 1 || !Number.isInteger(maxElements) || maxElements < 1 ||
      !Number.isInteger(maxGestureIds) || maxGestureIds < 1) {
    throw new RangeError('trace and element bounds must be positive integers');
  }
  let accepted = project(initialElements, maxElements);
  let observed = accepted;
  let active = null;
  let viewMode = false;
  let overflow = false;
  const entries = [];

  function append(entry) {
    if (entries.length >= maxEntries) {
      overflow = true;
      return;
    }
    entries.push(structuredClone(entry));
  }

  return {
    beginGesture(id) {
      if (active) throw new Error('a gesture is already active');
      if (typeof id !== 'string' || id.length === 0) throw new TypeError('gesture id is required');
      active = {id, observedIds: new Set(), remoteIds: new Set(), trackedIds: new Set(), attributionIncomplete: false};
      append({type: 'gesture-start', gestureId: id});
    },
    accept(elements, {kind = 'accepted'} = {}) {
      if (!['accepted', 'remote', 'rollback'].includes(kind)) throw new TypeError('unsupported update kind');
      const next = project(elements, maxElements);
      const ids = changedIds(accepted, next);
      append({type: 'accepted-update', kind, changedIds: ids, deletedIds: deletedIds(next, ids)});
      if (active && kind === 'remote') {
        for (const id of ids) trackIdentity(active, id, 'remoteIds', maxGestureIds);
      }
      accepted = next;
    },
    observe(elements) {
      const next = project(elements, maxElements);
      const ids = changedIds(observed, next);
      // Hydration that now matches the accepted scene is not a local gesture candidate.
      const candidateIds = changedIds(accepted, next);
      const attributedGestureId = active && !viewMode ? active.id : null;
      append({type: 'callback', changedIds: ids, deletedIds: deletedIds(next, ids),
        candidateIds, gestureId: attributedGestureId, viewMode, lateAfterViewMode: viewMode});
      if (active && !viewMode) {
        for (const id of candidateIds) trackIdentity(active, id, 'observedIds', maxGestureIds);
      }
      observed = next;
      return ids;
    },
    beginViewMode() {
      if (viewMode) return;
      viewMode = true;
      append({type: 'view-mode-start'});
    },
    endGesture(status = 'completed') {
      if (!active) throw new Error('no active gesture');
      if (!['completed', 'cancelled'].includes(status)) throw new TypeError('unsupported gesture status');
      const ambiguousIds = [...active.observedIds].filter(id => active.remoteIds.has(id)).sort();
      const result = {type: 'gesture-end', gestureId: active.id, status, ambiguousIds,
        attributionIncomplete: active.attributionIncomplete};
      append(result);
      active = null;
      return structuredClone(result);
    },
    read() {
      return {entries: structuredClone(entries), overflow};
    },
  };
}

function trackIdentity(gesture, id, setName, limit) {
  const target = gesture[setName];
  if (target.has(id)) return;
  if (!gesture.trackedIds.has(id)) {
    if (gesture.trackedIds.size >= limit) {
      gesture.attributionIncomplete = true;
      return;
    }
    gesture.trackedIds.add(id);
  }
  target.add(id);
}
