// Local limits for synthetic observations, independent of product limits.
const MAX_ROWS = 10_000;

function unavailable(reason) {
  return { status: "unavailable", reason };
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isId(value) {
  return typeof value === "string" && value.length <= 128 && value.trim().length > 0;
}

function isGeneration(value) {
  return isId(value) || (Number.isSafeInteger(value) && value >= 0);
}

function matchesSnapshot(row, snapshot) {
  return (row.scope === undefined || row.scope === snapshot.scope)
    && (row.generation === undefined || row.generation === snapshot.generation);
}

// Parents can occur outside the window or after their children. Walk each
// chain once without recursing, including chains with no mounted descendants.
function hierarchyProblem(items) {
  const checked = new Set();
  for (const id of items.keys()) {
    if (checked.has(id)) continue;
    const path = new Set();
    let current = id;
    while (current !== null && !checked.has(current)) {
      if (path.has(current)) return "parent-cycle";
      const item = items.get(current);
      if (!item) return "missing-parent";
      path.add(current);
      current = item.parentId;
    }
    for (const ancestor of path) checked.add(ancestor);
  }
}

function indexInventory(inventory, start, end) {
  const rows = inventory.rows;
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) return unavailable("invalid-inventory");
  const items = new Map();
  const groups = new Map();
  for (const row of rows) {
    if (!isRecord(row)) return unavailable("invalid-inventory");
    if (row.readable === false || row.visible === false) continue;
    if (row.readable !== true || row.visible !== true) return unavailable("invalid-inventory");
    if (!matchesSnapshot(row, inventory)) return unavailable("mixed-snapshots");
    const { id, parentId } = row;
    if (!isId(id) || items.has(id) || (parentId !== null && !isId(parentId))) {
      return unavailable("invalid-inventory");
    }

    // Save the ordinal now, but share the final size with later siblings.
    const group = groups.get(parentId) ?? { size: 0, mounted: 0 };
    groups.set(parentId, group);
    const inWindow = items.size >= start && items.size < end;
    group.size++;
    if (inWindow) group.mounted++;
    items.set(id, {
      parentId, group, position: group.size, windowPosition: inWindow ? group.mounted : null,
    });
  }
  const problem = hierarchyProblem(items);
  if (problem) return unavailable(problem);
  if (end > items.size) return unavailable("invalid-range");
  return { items };
}

function compareRows(capture, items, windowSize) {
  const rows = capture.rows;
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) return unavailable("invalid-capture");
  const matched = new Set();
  const positions = new Map();
  const findings = {};
  function count(key) {
    findings[key] = (findings[key] ?? 0) + 1;
  }

  for (const row of rows) {
    if (!isRecord(row)) return unavailable("invalid-capture");
    if (!matchesSnapshot(row, capture)) return unavailable("mixed-snapshots");
    const { id } = row;
    if (!isId(id)) return unavailable("invalid-capture");
    const expected = items.get(id);
    if (!expected || expected.windowPosition === null) {
      count("unexpectedRows");
      continue;
    }
    if (matched.has(id)) count("duplicateRows");
    matched.add(id);

    const { parentId, position, setSize } = row;
    if (parentId !== null && (!isId(parentId) || !items.has(parentId))) {
      count("missingParent");
    } else {
      if (parentId !== expected.parentId) count("wrongParent");
      // Collisions are local to the list in which the positions were observed.
      if (Number.isSafeInteger(position) && position > 0) {
        const seen = positions.get(parentId) ?? new Set();
        if (seen.has(position)) count("duplicatePosition");
        seen.add(position);
        positions.set(parentId, seen);
      }
    }

    if (position == null) count("missingPosition");
    else if (position !== expected.position) {
      count("wrongPosition");
      if (position === expected.windowPosition) count("windowRelativePosition");
    }

    if (setSize == null) count("missingSetSize");
    else if (setSize !== expected.group.size) {
      count("wrongSetSize");
      if (Number.isSafeInteger(setSize) && setSize > expected.group.size) count("oversizedSet");
    }
  }
  if (matched.size < windowSize) findings.missingRows = windowSize - matched.size;
  return { status: "compared", matched: matched.size, findings };
}

/**
 * GB-T7.03.02.T1 offline audit of supplied list semantics, regardless of markup.
 * Both snapshots carry readAccess, a scope binding reader, guild, board and
 * lineage, and a generation covering the accepted view, permissions and filter.
 * Optional per-row scope and generation must agree. The caller supplies
 * authorization. IDs and scope are nonblank strings up to 128 code units.
 * Generation can be such a string or a nonnegative safe integer.
 *
 * inventory.complete must attest to the whole ordered outline. Rows have id,
 * parentId (null for roots), readable and visible. Visibility means included
 * by the filter, independent of mounting. capture.start and end are zero-based
 * [start, end) offsets into the readable, visible order. Its rows report id,
 * parentId, one-based position and setSize. Each snapshot allows 10,000 rows.
 * No semantics are inferred from DOM or from unmounted observations.
 *
 * matched counts distinct mounted IDs observed. Findings count occurrences
 * and omit zeros. windowRelativePosition and oversizedSet are subsets of
 * wrongPosition and wrongSetSize. Neither pattern establishes its cause.
 */
export function auditOutlineListPositions(input) {
  const { inventory, capture } = input ?? {};
  if (!isRecord(inventory) || !isRecord(capture)
    || inventory.readAccess !== true || capture.readAccess !== true) {
    return unavailable("access-unavailable");
  }
  if (!isId(inventory.scope) || !isGeneration(inventory.generation)
    || capture.scope !== inventory.scope || capture.generation !== inventory.generation) {
    return unavailable("mixed-snapshots");
  }
  if (inventory.complete !== true) return unavailable("incomplete-inventory");
  const { start, end } = capture;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) {
    return unavailable("invalid-range");
  }
  const index = indexInventory(inventory, start, end);
  if (index.status === "unavailable") return index;
  return compareRows(capture, index.items, end - start);
}
