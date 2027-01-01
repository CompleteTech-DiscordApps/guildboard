const MAX_ROWS = 10_000;
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const validKey = (value) => typeof value === "string" && value.length > 0;

function unavailable(reason) {
  return { status: "unavailable", reason, target: null };
}

function indexBy(items, keyOf) {
  if (!Array.isArray(items) || items.length > MAX_ROWS) return null;
  const indices = new Map();
  for (const [index, item] of items.entries()) {
    const key = keyOf(item);
    if (!validKey(key) || indices.has(key)) return null;
    indices.set(key, index);
  }
  return indices;
}

function rowId(row) {
  if (!record(row)) return null;
  if (row.kind === "heading") return row.id;
  if (row.kind === "object" && record(row.fields)) return row.id;
  return null;
}

function isEditableField(row, propertyKey) {
  if (row.kind !== "object" || row.visible === false || !Object.hasOwn(row.fields, propertyKey)) return false;
  const field = row.fields[propertyKey];
  return record(field) && field.visible !== false && field.hidden !== true &&
    field.available !== false && field.disabled !== true &&
    field.readOnly !== true && field.editable !== false;
}

function location(row, rowIndex, propertyKey, columnIndex) {
  return { objectId: row.id, propertyKey, rowIndex, columnIndex };
}

function closestEditableColumn(row, rowIndex, columns, preferredIndex) {
  let best = null;
  for (let columnIndex = 0; columnIndex < columns.length; columnIndex++) {
    const propertyKey = columns[columnIndex];
    if (!isEditableField(row, propertyKey)) continue;
    const distance = Math.abs(columnIndex - preferredIndex);
    if (best === null || distance < best.distance) {
      best = { distance, target: location(row, rowIndex, propertyKey, columnIndex) };
    }
  }
  return best?.target ?? null;
}

/**
 * Propose vertical focus movement through editable fields in semantic outline
 * order. `preferredColumnKey` is caller-owned navigation state: a sparse row
 * may receive a nearby editable fallback target while retaining that preference.
 * `direction: "horizontal"` explicitly refocuses the named field in the current
 * row and resets the preference to its column. No field values are inspected or
 * changed.
 *
 * @param {{outline: Array, columns: string[], currentObjectId: string,
 *   propertyKey: string, direction: "next"|"previous"|"horizontal",
 *   preferredColumnKey?: string}} request
 */
export function proposeOutlineColumnNavigation(request) {
  if (!record(request)) return unavailable("invalid-navigation");
  const { outline, columns, currentObjectId, propertyKey, direction } = request;
  const rows = indexBy(outline, rowId);
  const columnIndices = indexBy(columns, (key) => key);
  if (!rows || !columnIndices) return unavailable("invalid-outline");
  if (!validKey(currentObjectId) || !validKey(propertyKey) ||
      !["next", "previous", "horizontal"].includes(direction)) {
    return unavailable("invalid-navigation");
  }

  const currentIndex = rows.get(currentObjectId);
  if (currentIndex === undefined || outline[currentIndex].kind !== "object" || outline[currentIndex].visible === false) {
    return unavailable("current-object-missing");
  }
  const currentColumnIndex = columnIndices.get(propertyKey);
  if (currentColumnIndex === undefined) return unavailable("property-not-in-columns");
  const preferredColumnKey = request.preferredColumnKey ?? propertyKey;
  const preferredIndex = columnIndices.get(preferredColumnKey);
  if (preferredIndex === undefined) return unavailable("preferred-column-not-in-columns");
  const current = outline[currentIndex];
  if (!isEditableField(current, propertyKey)) return unavailable("current-field-unavailable");

  if (direction === "horizontal") {
    return {
      status: "moved",
      target: location(current, currentIndex, propertyKey, currentColumnIndex),
      preferredColumnKey: propertyKey,
    };
  }

  const step = direction === "next" ? 1 : -1;
  for (let rowIndex = currentIndex + step; rowIndex >= 0 && rowIndex < outline.length; rowIndex += step) {
    const target = closestEditableColumn(outline[rowIndex], rowIndex, columns, preferredIndex);
    if (target) return { status: "moved", target, preferredColumnKey };
  }

  return {
    status: "boundary",
    target: location(current, currentIndex, propertyKey, currentColumnIndex),
    preferredColumnKey,
  };
}
