// Local observation budget, matching the outline location trail's row limit.
const boundedList = (items) => Array.isArray(items) && items.length <= 10_000;
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const validKey = (key) => typeof key === "string" && key.length > 0;
const validRef = (ref) => record(ref) && validKey(ref.objectId) && validKey(ref.propertyKey);
const fieldKey = ({ objectId, propertyKey }) => JSON.stringify([objectId, propertyKey]);
const compare = (a, b) => a.rowIndex - b.rowIndex || a.columnIndex - b.columnIndex;

function unavailable(reason) {
  return { status: "unavailable", reason, target: null, wrapped: false, targets: [], unresolved: [] };
}

function indexBy(items, keyOf) {
  if (!boundedList(items)) return null;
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
  if (row.kind === "heading" || (row.kind === "object" && record(row.fields))) return row.id;
  return null;
}

function locate({ objectId, propertyKey }, outline, rows, columns) {
  const rowIndex = rows.get(objectId);
  if (rowIndex === undefined) return { reason: "missing-object" };
  const row = outline[rowIndex];
  if (row.kind === "heading") return { reason: "heading" };
  if (row.visible === false) return { reason: "hidden" };
  const columnIndex = columns.get(propertyKey);
  if (columnIndex === undefined) return { reason: "missing-column" };
  if (!Object.hasOwn(row.fields, propertyKey)) return { reason: "missing-field" };

  const field = row.fields[propertyKey];
  if (!record(field)) return { reason: "unavailable-field" };
  if (field.visible === false || field.hidden === true) return { reason: "hidden" };
  if (field.available === false || field.disabled === true || field.readOnly === true || field.editable === false) {
    return { reason: "unavailable-field" };
  }
  return { rowIndex, columnIndex };
}

function survivingNeighbour(previous, start, step, fields) {
  if (start === undefined) return null;
  for (let distance = 1; distance < previous.length; distance++) {
    const index = start + distance * step;
    const ref = previous[(index + previous.length) % previous.length];
    const target = fields.get(fieldKey(ref));
    if (target && !target.reason) {
      return { target, wrapped: index < 0 || index >= previous.length };
    }
  }
  return null;
}

/**
 * Find one invalid control for an explicit navigation request. Supply fresh
 * outline-field-traversal rows, ordered columns and a separate list of findings
 * keyed by {objectId, propertyKey}. The result contains positions and counts
 * for editable targets and reasons for unresolved findings. It omits field
 * values and validation messages.
 *
 * Pass the last target as current and its ordered targets as previousTargets
 * within the same view. The caller supplies current read access as authorized
 * and replaces the entire result on read loss.
 * A corrected control anchors movement at its live position. If the control
 * disappeared, only a surviving old neighbour can take its place. Without
 * one, "cleared" leaves focus unset. A fresh start at either end never wraps.
 *
 * @param {{authorized: boolean, outline: Array, columns: string[], findings: Array,
 *   direction: "next"|"previous", current?: {objectId: string, propertyKey: string}|null,
 *   previousTargets?: Array<{objectId: string, propertyKey: string}>}} request
 */
export function traverseOutlineError(request) {
  if (!record(request) || !Object.hasOwn(request, "authorized") || request.authorized !== true) {
    return unavailable("read-unavailable");
  }
  const { outline, columns, findings, direction, current = null, previousTargets = [] } = request;
  const rows = indexBy(outline, rowId);
  const columnIndices = indexBy(columns, (key) => key);
  if (!rows || !columnIndices) return unavailable("invalid-outline");
  const previous = indexBy(previousTargets, (ref) => validRef(ref) ? fieldKey(ref) : null);
  if (!previous || (current !== null && !validRef(current)) || !["next", "previous"].includes(direction)) {
    return unavailable("invalid-navigation");
  }
  if (!boundedList(findings)) return unavailable("invalid-findings");

  const fields = new Map();
  const targets = [];
  const unresolved = [];
  for (const finding of findings) {
    if (!validRef(finding)) return unavailable("invalid-findings");
    const key = fieldKey(finding);
    const existing = fields.get(key);
    if (existing) {
      existing.findingCount++;
      continue;
    }
    const { objectId, propertyKey } = finding;
    const location = locate(finding, outline, rows, columnIndices);
    const entry = { objectId, propertyKey, findingCount: 1, ...location };
    fields.set(key, entry);
    if (location.reason) unresolved.push(entry);
    else targets.push(entry);
  }

  targets.sort(compare);
  const result = { targets, unresolved, target: null, wrapped: false };
  if (!targets.length) return { ...result, status: "empty" };

  const forward = direction === "next";
  const edge = forward ? targets[0] : targets.at(-1);
  if (!current) return { ...result, status: "moved", target: edge };

  const anchor = locate(current, outline, rows, columnIndices);
  if (anchor.reason) {
    const start = previous.get(fieldKey(current));
    const survivor = survivingNeighbour(previousTargets, start, forward ? 1 : -1, fields);
    return survivor ? { ...result, status: "moved", ...survivor } : { ...result, status: "cleared" };
  }

  const next = forward
    ? targets.find((target) => compare(target, anchor) > 0)
    : targets.findLast((target) => compare(target, anchor) < 0);
  return { ...result, status: "moved", target: next ?? edge, wrapped: !next };
}
