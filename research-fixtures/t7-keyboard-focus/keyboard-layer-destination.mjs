const validRows = (rows) => Array.isArray(rows)
  && rows.every((row) => row && typeof row.id === "string" && row.id.length > 0)
  && new Set(rows.map((row) => row.id)).size === rows.length;

const labelFor = (row) => {
  if (typeof row?.label !== "string") return "Untitled layer";
  const label = row.label.replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").replace(/\s+/gu, " ").trim();
  return label || "Untitled layer";
};

function describeGap(left, right, position, count) {
  const location = `Position ${position + 1} of ${count + 1}`;
  if (!left && !right) return `${location}; board is empty`;
  if (!left) return `${location}; before ${labelFor(right)}`;
  if (!right) return `${location}; after ${labelFor(left)}`;
  return `${location}; between ${labelFor(left)} and ${labelFor(right)}`;
}

function project(rows, movingIds) {
  const stationary = rows.filter((row) => !movingIds.has(row.id));
  const gaps = [];
  for (let index = 0; index <= stationary.length; index += 1) {
    const left = stationary[index - 1] ?? null;
    const right = stationary[index] ?? null;
    const order = stationary.slice();
    order.splice(index, 0, ...rows.filter((row) => movingIds.has(row.id)));

    // The insertion preserves the existing order when the selected rows are
    // already contiguous at this exact gap. Such destinations are no-ops.
    if (order.length === rows.length && order.every((row, rowIndex) => row.id === rows[rowIndex]?.id)) continue;

    gaps.push({
      key: JSON.stringify([left?.id ?? null, right?.id ?? null]),
      leftId: left?.id ?? null,
      rightId: right?.id ?? null,
      leftIndex: index - 1,
      rightIndex: index,
      leftLabel: left ? labelFor(left) : null,
      rightLabel: right ? labelFor(right) : null,
      position: index,
      announcement: describeGap(left, right, index, stationary.length),
      order: order.map((row) => row.id),
    });
  }
  return gaps;
}

/**
 * Build a board-local, synthetic keyboard destination model. `rows` are the
 * current eligible rows in display order; group legality is supplied by the
 * caller through this eligibility projection.
 */
export function createLayerDestinationSession({ boardId, rows, movingIds }) {
  if (typeof boardId !== "string" || !boardId || !validRows(rows) || !Array.isArray(movingIds)) {
    return { status: "invalid", destinations: [], cancel: () => ({ status: "cancelled" }) };
  }
  const moveSet = new Set(movingIds);
  if (moveSet.size === 0 || moveSet.size !== movingIds.length || [...moveSet].some((id) => !rows.some((row) => row.id === id))) {
    return { status: "invalid", destinations: [], cancel: () => ({ status: "cancelled" }) };
  }

  let active = true;
  const destinations = project(rows, moveSet);
  return Object.freeze({
    status: "ready",
    boardId,
    destinations: Object.freeze(destinations.map((destination) => Object.freeze({ ...destination, order: Object.freeze(destination.order) }))),
    cancel() {
      if (!active) return { status: "cancelled" };
      active = false;
      return { status: "cancelled" };
    },
    confirm(destinationKey, current) {
      if (!active) return { status: "cancelled" };
      if (!current || current.boardId !== boardId) return { status: "stale" };
      if (!validRows(current.rows) || moveSet.size !== movingIds.length || [...moveSet].some((id) => !current.rows.some((row) => row.id === id))) {
        active = false;
        return { status: "missing-member" };
      }
      const currentDestination = project(current.rows, moveSet).find((candidate) => candidate.key === destinationKey);
      const originalDestination = destinations.find((candidate) => candidate.key === destinationKey);
      if (!currentDestination || !originalDestination
        || currentDestination.leftIndex !== originalDestination.leftIndex
        || currentDestination.rightIndex !== originalDestination.rightIndex
        || currentDestination.leftLabel !== originalDestination.leftLabel
        || currentDestination.rightLabel !== originalDestination.rightLabel) {
        active = false;
        return { status: "stale" };
      }
      active = false;
      return { status: "confirmed", boardId, order: currentDestination.order.slice(), announcement: currentDestination.announcement };
    },
  });
}
