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
}) {
  if (typeof boardId !== "string" || boardId.length === 0) throw new TypeError("boardId is required");
  if (!Array.isArray(records) || !Array.isArray(displayOrder)) throw new TypeError("records and displayOrder must be arrays");
  if (access !== "editor" && access !== "viewer") throw new TypeError("access must be editor or viewer");

  // Callers normally supply an authorized live slice. Filtering these markers
  // makes accidental inclusion fail closed without ever copying hidden labels.
  const live = records.filter((record) => record && record.deleted !== true && record.authorized !== false);
  const objects = new Map();
  for (const record of live) {
    if (typeof record.id !== "string" || !record.id || typeof record.name !== "string") {
      throw new TypeError("each live record needs a stable ID and name");
    }
    if (objects.has(record.id)) throw new Error(`duplicate object ID: ${record.id}`);
    if (!Array.isArray(record.groupPath)) throw new TypeError(`groupPath for ${record.id} must be an array`);
    objects.set(record.id, { id: record.id, name: record.name, groupPath: record.groupPath });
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
  let activeId = focusedId ?? (sameBoard ? viewState.get(previous).focusedId : undefined) ?? firstObjectId(objects, order) ?? firstGroupId(groups);
  const allRows = flatten(children, groups, objects, expanded);
  if (!allRows.some((entry) => entry.id === activeId && entry.kind === focusKind(activeId, groups, objects))) {
    activeId = sameBoard ? nearestVisibleFocus(viewState.get(previous).focusedId, groups, objects, allRows) : null;
  }
  if (activeId === null && allRows.length) activeId = allRows[0].kind === "group" ? allRows[0].groupId : allRows[0].id;

  const rows = allRows.map((entry) => ({
    id: entry.kind === "group" ? `group:${entry.groupId}` : entry.id,
    kind: entry.kind,
    objectId: entry.kind === "object" ? entry.id : undefined,
    groupId: entry.kind === "group" ? entry.groupId : undefined,
    name: entry.name,
    level: entry.level,
    position: entry.position,
    expanded: entry.kind === "group" ? expanded.has(entry.groupId) : undefined,
    focused: entry.kind === "group" ? activeId === entry.groupId : activeId === entry.id,
  }));

  const state = { boardId, groups, objects, children, expanded, focusedId: activeId, access };
  const view = {
    boardId,
    access,
    rows,
    focusId: activeId,
    focus(id) {
      if (!allRows.some((entry) => entry.id === id && (entry.kind === "object" ? objects.has(id) : groups.has(id)))) return this;
      return createGroupTree({ boardId, records: [...objects.values()], displayOrder: [...objects.keys()].sort((a, b) => order.get(a) - order.get(b)), access, previous: view, focusedId: id });
    },
    setExpanded(id, value) {
      if (!groups.has(id)) throw new Error(`unknown group: ${id}`);
      const next = new Set(expanded);
      if (value) next.add(id); else next.delete(id);
      return createGroupTree({ boardId, records: [...objects.values()], displayOrder: [...objects.keys()].sort((a, b) => order.get(a) - order.get(b)), access, previous: view, expandedGroupIds: next });
    },
    moveToParent() {
      const current = allRows.find((entry) => entry.id === activeId && (entry.kind === "object" ? objects.has(activeId) : groups.has(activeId)));
      if (!current) return this;
      const parent = current.kind === "object" ? objects.get(current.id).groupPath.at(-1)?.id ?? null : groups.get(current.id).parentId;
      return parent === null ? this : this.focus(parent);
    },
    moveToChild() {
      const current = allRows.find((entry) => entry.id === activeId && groups.has(entry.id));
      if (!current) return this;
      const next = expanded.has(current.id) ? this : this.setExpanded(current.id, true);
      const child = next.rows.find((entry) => entry.level === current.level + 1 && (entry.objectId && objects.get(entry.objectId)?.groupPath.at(-1)?.id === current.id || entry.groupId && groups.get(entry.groupId)?.parentId === current.id));
      return child ? next.focus(child.kind === "group" ? child.groupId : child.objectId) : next;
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

function focusKind(id, groups, objects) {
  if (id === undefined || id === null) return null;
  return objects.has(id) ? "object" : groups.has(id) ? "group" : null;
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

function nearestVisibleFocus(previousId, groups, objects, rows) {
  if (previousId === undefined || previousId === null) return null;
  const previousGroup = groups.get(previousId);
  if (previousGroup) {
    for (let id = previousGroup.id; id !== null; id = groups.get(id)?.parentId ?? null) {
      if (rows.some((entry) => entry.kind === "group" && entry.id === id)) return id;
    }
  }
  const previousObject = objects.get(previousId);
  if (previousObject) {
    for (const group of [...previousObject.groupPath].reverse()) {
      if (rows.some((entry) => entry.kind === "group" && entry.id === group.id)) return group.id;
    }
  }
  return null;
}
