const KIND_LABELS = new Map([
  ["shape", ["shape", "shapes"]],
  ["note", ["note", "notes"]],
  ["text", ["text item", "text items"]],
  ["connector", ["connector", "connectors"]],
  ["image", ["image", "images"]],
]);

function requireObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object`);
  }
  return value;
}

function readInventoryEntry(entry) {
  requireObject(entry, "Inventory entry");
  if (typeof entry.id !== "string" || entry.id.length === 0) {
    throw new TypeError("Inventory IDs must be nonempty strings");
  }
  if (entry.readable !== undefined && typeof entry.readable !== "boolean") {
    throw new TypeError("readable must be a boolean when supplied");
  }
  if (entry.editable !== undefined && typeof entry.editable !== "boolean") {
    throw new TypeError("editable must be a boolean when supplied");
  }
  if (entry.kind !== undefined && typeof entry.kind !== "string") {
    throw new TypeError("kind must be a string when supplied");
  }
  return {
    id: entry.id,
    readable: entry.readable === true,
    kind: entry.kind,
    editable: entry.editable,
  };
}

function sameMetadata(left, right) {
  return left.readable === right.readable && left.kind === right.kind && left.editable === right.editable;
}

function focusDescription(focusId, visibleById, selectedIds) {
  if (!focusId || !visibleById.has(focusId)) return "No item is focused.";
  return selectedIds.has(focusId)
    ? "Focus is on a selected item."
    : "Focus is on an unselected item.";
}

/**
 * Turn the current accessible selection projection and a caller-supplied
 * readable-kind/editability inventory into a bounded spoken summary. Only
 * visible items marked selected by the projection count. Focus is reported
 * separately. Conflicting or absent metadata is unknown; this helper neither
 * infers authority nor speaks object identifiers or display names.
 *
 * @param {{selection: object, inventory: Array<object>}} input
 * @returns {{summary: string, expanded: string, incomplete: boolean}}
 */
export function summarizeAccessibleSelection({ selection, inventory } = {}) {
  requireObject(selection, "selection");
  if (!Array.isArray(selection.items)) throw new TypeError("selection.items must be an array");
  if (!Array.isArray(inventory)) throw new TypeError("inventory must be an array");

  const visibleById = new Map();
  const seenIds = new Set();
  for (const item of selection.items) {
    requireObject(item, "Projected item");
    if (typeof item.id !== "string" || item.id.length === 0 || seenIds.has(item.id)) {
      throw new TypeError("Projected item IDs must be nonempty and unique");
    }
    seenIds.add(item.id);
    if (typeof item.visible !== "boolean" || typeof item.selected !== "boolean") {
      throw new TypeError("Projected visibility and selected state must be booleans");
    }
    if (item.visible) visibleById.set(item.id, item);
  }

  const selectedIds = new Set([...visibleById.values()]
    .filter((item) => item.selected)
    .map((item) => item.id));
  const selectedCount = selectedIds.size;
  const metadataById = new Map();
  const conflicted = new Set();
  for (const raw of inventory) {
    const metadata = readInventoryEntry(raw);
    if (!metadataById.has(metadata.id)) {
      metadataById.set(metadata.id, metadata);
    } else if (!sameMetadata(metadataById.get(metadata.id), metadata)) {
      conflicted.add(metadata.id);
    }
  }

  const kindCounts = new Map();
  let editableCount = 0;
  let notEditableCount = 0;
  let unknownCount = 0;
  for (const id of selectedIds) {
    const metadata = metadataById.get(id);
    if (!metadata || conflicted.has(id) || !metadata.readable ||
      !KIND_LABELS.has(metadata.kind) || typeof metadata.editable !== "boolean") {
      unknownCount += 1;
      continue;
    }
    const kind = kindCounts.get(metadata.kind) ?? { total: 0, editable: 0, notEditable: 0 };
    kind.total += 1;
    if (metadata.editable) {
      editableCount += 1;
      kind.editable += 1;
    } else {
      notEditableCount += 1;
      kind.notEditable += 1;
    }
    kindCounts.set(metadata.kind, kind);
  }

  const incomplete = unknownCount > 0;
  const focus = focusDescription(selection.state?.focusId, visibleById, selectedIds);
  if (selectedCount === 0) return { summary: `No items selected. ${focus}`, expanded: "", incomplete: false };

  const countText = `${selectedCount} ${selectedCount === 1 ? "item" : "items"} selected.`;
  const editText = [
    editableCount ? `${editableCount} can be edited` : "",
    notEditableCount ? `${notEditableCount} cannot` : "",
    unknownCount ? `${unknownCount} ${unknownCount === 1 ? "has" : "have"} unknown details` : "",
  ].filter(Boolean).join("; ");
  const summary = [
    countText,
    editText ? `${editText}.` : "",
    incomplete ? "Some item details are unavailable." : "",
    focus,
  ].filter(Boolean).join(" ");

  const breakdown = [...kindCounts.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([kind, count]) => {
      const [singular, plural] = KIND_LABELS.get(kind);
      const noun = count.total === 1 ? singular : plural;
      const edit = [
        count.editable ? `${count.editable} can be edited` : "",
        count.notEditable ? `${count.notEditable} cannot` : "",
      ].filter(Boolean).join("; ");
      return `${count.total} ${noun}${edit ? ` (${edit})` : ""}`;
    });
  if (unknownCount) breakdown.push(`${unknownCount} with unknown details`);
  if (incomplete) breakdown.push("Details incomplete");
  return { summary, expanded: breakdown.join("; "), incomplete };
}
