const viewState = new WeakMap();

/**
 * Build an accessible, flattened outline from already-authorized live records.
 * Group paths are parent-first arrays of { id, name }; displayOrder contains
 * every live object ID exactly once. No persisted group shape is assumed.
 */
export function createGroupTree({
  boardId,
  records,
  displayOrder,
  access,
  previous,
  expandedGroupIds,
  focusedId,
  focusedKind,
}) {
  if (typeof boardId !== "string" || boardId.length === 0) throw new TypeError("boardId is required");
  if (!Array.isArray(records) || !Array.isArray(displayOrder)) throw new TypeError("records and displayOrder must be arrays");
  if (access !== "editor" && access !== "viewer") throw new TypeError("access must be editor or viewer");

  // Require an affirmative authorization marker and accept only a boolean live marker.
  const live = records.filter((record) => record && record.authorized === true &&
    (record.deleted === undefined || record.deleted === false));
  const objects = new Map();
  for (const record of live) {
    if (typeof record.id !== "string" || !record.id || typeof record.name !== "string") {
      throw new TypeError("each live record needs a stable ID and name");
    }
    if (objects.has(record.id)) throw new Error(`duplicate object ID: ${record.id}`);
    if (!Array.isArray(record.groupPath)) throw new TypeError(`groupPath for ${record.id} must be an array`);
    objects.set(record.id, { id: record.id, name: record.name, groupPath: record.groupPath, authorized: true });
  }

  const order = new Map();
  for (const id of displayOrder) {
    if (typeof id !== "string" || order.has(id)) throw new Error("displayOrder has duplicate or invalid object IDs");
    if (!objects.has(id)) throw new Error(`displayOrder includes unavailable object: ${id}`);
    order.set(id, order.size);
  }
  if (order.size !== objects.size) throw new Error("displayOrder must contain every live object exactly once");

  const groups = new Map();
  for (const object of objects.values()) {
    let parentId = null;
    for (const group of object.groupPath) {
      if (!group || typeof group.id !== "string" || !group.id || typeof group.name !== "string") {
        throw new TypeError(`invalid group path for ${object.id}`);
      }
      const prior = groups.get(group.id);
      if (prior && (prior.name !== group.name || prior.parentId !== parentId)) {
        throw new Error(`conflicting group path for ${group.id}`);
      }
      if (!prior) groups.set(group.id, { id: group.id, name: group.name, parentId, children: [], firstOrder: order.get(object.id) });
      else prior.firstOrder = Math.min(prior.firstOrder, order.get(object.id));
      parentId = group.id;
    }
  }

  const children = new Map();
  const append = (parent, child) => {
    const bucket = children.get(parent) ?? [];
    bucket.push(child);
    children.set(parent, bucket);
  };
  for (const group of groups.values()) {
    if (group.parentId !== null && !groups.has(group.parentId)) throw new Error(`missing parent group: ${group.parentId}`);
    append(group.parentId, { kind: "group", id: group.id, sortOrder: group.firstOrder });
  }
  for (const object of objects.values()) {
    const parentId = object.groupPath.at(-1)?.id ?? null;
    append(parentId, { kind: "object", id: object.id, sortOrder: order.get(object.id) });
  }
  for (const bucket of children.values()) bucket.sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));

  const sameBoard = previous && viewState.get(previous)?.boardId === boardId;
  const expanded = new Set(expandedGroupIds ?? (sameBoard
    ? viewState.get(previous).expanded
    : groups.keys()));
  for (const id of [...expanded]) if (!groups.has(id)) expanded.delete(id);
  let activeFocus = focusedId !== undefined
    ? resolveFocus(focusedId, focusedKind, groups, objects)
    : sameBoard ? viewState.get(previous).focus : null;
  if (!activeFocus) activeFocus = firstObjectId(objects, order) !== undefined
    ? { kind: "object", id: firstObjectId(objects, order) }
    : firstGroupId(groups) !== null ? { kind: "group", id: firstGroupId(groups) } : null;
  const allRows = flatten(children, groups, objects, expanded);
  if (!activeFocus || !allRows.some((entry) => entry.id === activeFocus.id && entry.kind === activeFocus.kind)) {
    activeFocus = sameBoard ? nearestVisibleFocus(viewState.get(previous).focus, groups, objects, allRows) : null;
  }
  if (activeFocus === null && allRows.length) activeFocus = { kind: allRows[0].kind, id: allRows[0].id };

  const rows = allRows.map((entry) => ({
    id: entry.kind === "group" ? `group:${entry.groupId}` : entry.id,
    kind: entry.kind,
    objectId: entry.kind === "object" ? entry.id : undefined,
    groupId: entry.kind === "group" ? entry.groupId : undefined,
    name: entry.name,
    level: entry.level,
    position: entry.position,
    expanded: entry.kind === "group" ? expanded.has(entry.groupId) : undefined,
    focused: activeFocus?.kind === entry.kind && activeFocus.id === entry.id,
  }));

  const state = { boardId, groups, objects, children, expanded, focus: activeFocus, access };
  const view = {
    boardId,
    access,
    rows,
    focusId: activeFocus?.id ?? null,
    focusKind: activeFocus?.kind ?? null,
    focus(id, kind) {
      const target = resolveFocus(id, kind, groups, objects);
      if (!target || !allRows.some((entry) => entry.id === target.id && entry.kind === target.kind)) return this;
      return createGroupTree({ boardId, records: [...objects.values()], displayOrder: [...objects.keys()].sort((a, b) => order.get(a) - order.get(b)), access, previous: view, focusedId: target.id, focusedKind: target.kind });
    },
    setExpanded(id, value) {
      if (!groups.has(id)) throw new Error(`unknown group: ${id}`);
      const next = new Set(expanded);
      if (value) next.add(id); else next.delete(id);
      return createGroupTree({ boardId, records: [...objects.values()], displayOrder: [...objects.keys()].sort((a, b) => order.get(a) - order.get(b)), access, previous: view, expandedGroupIds: next });
    },
    moveToParent() {
      const current = allRows.find((entry) => entry.id === activeFocus?.id && entry.kind === activeFocus?.kind);
      if (!current) return this;
      const parent = current.kind === "object" ? objects.get(current.id).groupPath.at(-1)?.id ?? null : groups.get(current.id).parentId;
      return parent === null ? this : this.focus(parent, "group");
    },
    moveToChild() {
      const current = allRows.find((entry) => entry.id === activeFocus?.id && entry.kind === "group");
      if (!current) return this;
      const next = expanded.has(current.id) ? this : this.setExpanded(current.id, true);
      const child = next.rows.find((entry) => entry.level === current.level + 1 && (entry.objectId && objects.get(entry.objectId)?.groupPath.at(-1)?.id === current.id || entry.groupId && groups.get(entry.groupId)?.parentId === current.id));
      return child ? next.focus(child.kind === "group" ? child.groupId : child.objectId, child.kind) : next;
    },
  };
  // Keep only the minimal prior navigation state; viewState is not enumerable.
  viewState.set(view, state);
  return view;
}

function firstObjectId(objects, order) {
  return [...objects.keys()].sort((a, b) => order.get(a) - order.get(b))[0];
}

function firstGroupId(groups) {
  return groups.values().next().value?.id ?? null;
}

function resolveFocus(id, kind, groups, objects) {
  if (id === undefined || id === null) return null;
  if (kind === "group" && groups.has(id)) return { kind, id };
  if (kind === "object" && objects.has(id)) return { kind, id };
  if (kind !== undefined) return null;
  if (objects.has(id)) return { kind: "object", id };
  if (groups.has(id)) return { kind: "group", id };
  return null;
}

function flatten(children, groups, objects, expanded) {
  const rows = [];
  const visit = (parentId, level) => {
    const entries = children.get(parentId) ?? [];
    entries.forEach((entry, index) => {
      if (entry.kind === "group") {
        const group = groups.get(entry.id);
        rows.push({ kind: "group", groupId: group.id, name: group.name, level, position: index + 1, id: group.id });
        if (expanded.has(group.id)) visit(group.id, level + 1);
      } else {
        const object = objects.get(entry.id);
        rows.push({ kind: "object", id: object.id, name: object.name, level, position: index + 1 });
      }
    });
  };
  visit(null, 1);
  return rows;
}

function nearestVisibleFocus(previousFocus, groups, objects, rows) {
  if (!previousFocus) return null;
  const previousGroup = previousFocus.kind === "group" ? groups.get(previousFocus.id) : null;
  if (previousGroup) {
    for (let id = previousGroup.id; id !== null; id = groups.get(id)?.parentId ?? null) {
      if (rows.some((entry) => entry.kind === "group" && entry.id === id)) return { kind: "group", id };
    }
  }
  const previousObject = previousFocus.kind === "object" ? objects.get(previousFocus.id) : null;
  if (previousObject) {
    for (const group of [...previousObject.groupPath].reverse()) {
      if (rows.some((entry) => entry.kind === "group" && entry.id === group.id)) return { kind: "group", id: group.id };
    }
  }
  return null;
}
