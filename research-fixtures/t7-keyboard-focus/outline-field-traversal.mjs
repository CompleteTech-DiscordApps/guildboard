const DIRECTIONS = new Set(["next", "previous"]);

function validColumns(columns) {
  return Array.isArray(columns) &&
    columns.every((key) => typeof key === "string" && key.length > 0) &&
    new Set(columns).size === columns.length;
}

function validOutline(outline) {
  if (!Array.isArray(outline)) return false;

  const ids = new Set();
  for (const row of outline) {
    if (
      row === null || typeof row !== "object" ||
      (row.kind !== "heading" && row.kind !== "object") ||
      typeof row.id !== "string" || row.id.length === 0 || ids.has(row.id)
    ) return false;
    ids.add(row.id);

    if (row.kind === "object" && (!row.fields || typeof row.fields !== "object" || Array.isArray(row.fields))) {
      return false;
    }
  }
  return true;
}

function availableField(row, propertyKey) {
  if (!Object.hasOwn(row.fields, propertyKey)) return false;
  const field = row.fields[propertyKey];
  if (field === null || typeof field !== "object" || Array.isArray(field)) return false;
  return field.available !== false && field.disabled !== true;
}

function location(row, rowIndex, propertyKey, columnIndex) {
  return { objectId: row.id, propertyKey, rowIndex, columnIndex };
}

/**
 * Move by a logical property through the visible semantic outline. Row and
 * column positions are returned for rendering, but identity remains the
 * stable object ID and property key supplied by the caller.
 *
 * @param {{outline: Array, columns: string[], currentObjectId: string, propertyKey: string, direction: "next"|"previous", dirty?: boolean, draft?: unknown}} request
 * @returns {{status: "moved", objectId: string, propertyKey: string, rowIndex: number, columnIndex: number} | {status: "boundary", direction: "next"|"previous", objectId: string, propertyKey: string, rowIndex: number, columnIndex: number} | {status: "blocked", reason: "dirty-field", objectId: string, propertyKey: string, draft?: unknown} | {status: "unavailable", reason: string}}
 */
export function traverseOutlineField(request) {
  const { outline, columns, currentObjectId, propertyKey, direction } = request ?? {};
  if (!validOutline(outline)) return { status: "unavailable", reason: "invalid-outline" };
  if (!validColumns(columns)) return { status: "unavailable", reason: "invalid-navigation" };
  if (typeof currentObjectId !== "string" || typeof propertyKey !== "string" || !DIRECTIONS.has(direction)) {
    return { status: "unavailable", reason: "invalid-navigation" };
  }

  const columnIndex = columns.indexOf(propertyKey);
  if (columnIndex < 0) return { status: "unavailable", reason: "property-not-in-columns" };

  const currentIndex = outline.findIndex((row) => row.kind === "object" && row.id === currentObjectId);
  if (currentIndex < 0 || outline[currentIndex].visible === false) {
    return { status: "unavailable", reason: "current-object-missing" };
  }

  const current = outline[currentIndex];
  if (!availableField(current, propertyKey)) {
    return { status: "unavailable", reason: "current-field-unavailable" };
  }
  if (request.dirty === true) {
    return {
      status: "blocked",
      reason: "dirty-field",
      objectId: currentObjectId,
      propertyKey,
      ...(Object.hasOwn(request, "draft") ? { draft: request.draft } : {}),
    };
  }

  const step = direction === "next" ? 1 : -1;
  for (let rowIndex = currentIndex + step; rowIndex >= 0 && rowIndex < outline.length; rowIndex += step) {
    const row = outline[rowIndex];
    if (row.kind !== "object" || row.visible === false || !availableField(row, propertyKey)) continue;
    return { status: "moved", ...location(row, rowIndex, propertyKey, columnIndex) };
  }

  return {
    status: "boundary",
    direction,
    ...location(current, currentIndex, propertyKey, columnIndex),
  };
}
