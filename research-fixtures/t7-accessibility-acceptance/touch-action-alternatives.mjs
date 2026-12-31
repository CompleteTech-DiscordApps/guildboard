const DEFAULT_MAX_STATES = 10_000;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireString(value, label) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
}

function isInScope(action, gesture) {
  return action.board === gesture.board
    && action.role === gesture.role
    && action.layout === gesture.layout;
}

function isSinglePointer(action) {
  return Number.isInteger(action.pointerCount)
    && action.pointerCount >= 0
    && action.pointerCount <= 1
    && (action.pointerCount === 1 || action.keyboard === true);
}

function scopedVisibleActions(actions, gesture) {
  return actions.filter((action) => action.visible === true && isInScope(action, gesture));
}

function graphRoots(actions) {
  const childIds = new Set(actions.flatMap((action) => action.children));
  return actions.filter((action) => !childIds.has(action.id)).map((action) => action.id).sort();
}

function reachableFrom(roots, byId, maxStates) {
  const reachable = new Set();
  const queue = [...roots];
  let visits = 0;
  while (queue.length > 0) {
    const id = queue.shift();
    if (reachable.has(id)) continue;
    if (++visits > maxStates) throw new RangeError(`graph traversal exceeded maxStates (${maxStates})`);
    reachable.add(id);
    for (const childId of [...byId.get(id).children].sort()) queue.push(childId);
  }
  return reachable;
}

function findCycles(actions, byId, maxStates) {
  const state = new Map();
  const cycles = [];
  const seenCycles = new Set();
  const stack = [];
  let visits = 0;

  function visit(id) {
    if (++visits > maxStates) throw new RangeError(`graph traversal exceeded maxStates (${maxStates})`);
    state.set(id, 1);
    stack.push(id);
    for (const childId of [...byId.get(id).children].sort()) {
      if (state.get(childId) === 1) {
        const start = stack.indexOf(childId);
        const actionIds = [...stack.slice(start), childId];
        const ring = actionIds.slice(0, -1);
        const rotations = ring.map((_, index) => [...ring.slice(index), ...ring.slice(0, index)]);
        rotations.sort((left, right) => left.join("\u0000").localeCompare(right.join("\u0000")));
        const key = rotations[0].join("\u0000");
        if (!seenCycles.has(key)) {
          seenCycles.add(key);
          const canonical = rotations[0];
          cycles.push({ actionIds: [...canonical, canonical[0]] });
        }
      } else if (!state.has(childId)) {
        visit(childId);
      }
    }
    stack.pop();
    state.set(id, 2);
  }

  for (const action of [...actions].sort((left, right) => left.id.localeCompare(right.id))) {
    if (!state.has(action.id)) visit(action.id);
  }
  return cycles.sort((left, right) => left.actionIds.join("\u0000").localeCompare(right.actionIds.join("\u0000")));
}

function findMatchingPath(roots, byId, gesture, maxStates) {
  const queue = roots.map((id) => [id]);
  const visitedPaths = new Set();
  let visits = 0;
  while (queue.length > 0) {
    const path = queue.shift();
    const id = path.at(-1);
    const key = path.join("\u0000");
    if (visitedPaths.has(key)) continue;
    visitedPaths.add(key);
    if (++visits > maxStates) throw new RangeError(`graph traversal exceeded maxStates (${maxStates})`);
    const action = byId.get(id);
    if (action.enabled === true && isSinglePointer(action) && action.outcome === gesture.outcome) return path;
    for (const childId of [...action.children].sort()) {
      if (!path.includes(childId)) queue.push([...path, childId]);
    }
  }
  return null;
}

/**
 * Check declared alternatives for synthetic canvas gestures.
 * Actions use { id, board, role, layout, visible, enabled, pointerCount,
 * keyboard?, outcome, children? }; child references describe menu navigation.
 * Gestures use { id, board, role, layout, outcome } and may annotate
 * multipoint/pathDependent. This checks declarations only, not runtime behavior.
 */
export function checkTouchActionAlternatives({ actions, gestures, maxStates = DEFAULT_MAX_STATES } = {}) {
  if (!Array.isArray(actions) || !Array.isArray(gestures)) {
    throw new TypeError("actions and gestures must be arrays");
  }
  if (!Number.isSafeInteger(maxStates) || maxStates < 1) {
    throw new RangeError("maxStates must be a positive safe integer");
  }

  const actionIds = new Set();
  for (const action of actions) {
    if (!isRecord(action)) throw new TypeError("each action must be an object");
    requireString(action.id, "action id");
    requireString(action.board, `action ${action.id} board`);
    requireString(action.role, `action ${action.id} role`);
    requireString(action.layout, `action ${action.id} layout`);
    if (typeof action.visible !== "boolean" || typeof action.enabled !== "boolean") {
      throw new TypeError(`action ${action.id} visibility and enabled state must be booleans`);
    }
    if (!Array.isArray(action.children ?? [])) throw new TypeError(`action ${action.id} children must be an array`);
    if (action.outcome !== null && action.outcome !== undefined) requireString(action.outcome, `action ${action.id} outcome`);
    if (actionIds.has(action.id)) throw new TypeError("actions must have unique action ids");
    actionIds.add(action.id);
  }
  for (const action of actions) {
    for (const childId of action.children ?? []) {
      requireString(childId, `action ${action.id} child id`);
      if (!actionIds.has(childId)) throw new TypeError(`unknown child action: ${childId}`);
    }
  }
  const gestureIds = new Set();
  for (const gesture of gestures) {
    if (!isRecord(gesture)) throw new TypeError("each gesture must be an object");
    for (const key of ["id", "board", "role", "layout", "outcome"]) requireString(gesture[key], `gesture ${key}`);
    if (gestureIds.has(gesture.id)) throw new TypeError("gestures must have unique gesture ids");
    gestureIds.add(gesture.id);
  }

  const matches = [];
  const missingAlternatives = [];
  const unreachableControls = [];
  const disabledSteps = [];
  const cycles = [];
  const cycleKeys = new Set();
  for (const gesture of gestures) {
    const visible = scopedVisibleActions(actions, gesture).map((action) => ({ ...action, children: action.children ?? [] }));
    const byId = new Map(visible.map((action) => [action.id, action]));
    const scopedEdges = visible.map((action) => ({
      ...action,
      children: action.children.filter((childId) => byId.has(childId)),
    }));
    const scopedById = new Map(scopedEdges.map((action) => [action.id, action]));
    const roots = graphRoots(scopedEdges);
    const reachable = reachableFrom(roots, scopedById, maxStates);

    for (const action of scopedEdges) {
      if (!reachable.has(action.id)) unreachableControls.push({ gestureId: gesture.id, actionId: action.id });
      if (action.enabled === false) disabledSteps.push({ gestureId: gesture.id, actionId: action.id });
    }
    for (const cycle of findCycles(scopedEdges, scopedById, maxStates)) {
      const key = `${gesture.board}\u0000${gesture.role}\u0000${gesture.layout}\u0000${cycle.actionIds.join("\u0000")}`;
      if (!cycleKeys.has(key)) {
        cycleKeys.add(key);
        cycles.push({ gestureId: gesture.id, actionIds: cycle.actionIds });
      }
    }
    const path = findMatchingPath(roots, scopedById, gesture, maxStates);
    if (path) matches.push({ gestureId: gesture.id, actionIds: path });
    else missingAlternatives.push({ gestureId: gesture.id, outcome: gesture.outcome });
  }
  return { matches, missingAlternatives, unreachableControls, disabledSteps, cycles };
}
