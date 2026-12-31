// GB-T7.03.01.T1 offline outline experiment. These limits apply only to
// supplied observations and keyboard history in this fixture.
const MAX_ITEMS = 10000;
const validId = (id) => typeof id === "string" && id.length <= 256 && id.trim() !== "";
const unavailable = () => ({ status: "unavailable" });
const heading = () => ({ status: "unavailable", focus: { kind: "heading" } });

function readableItems(items, { guildId, boardId, lineageId }) {
  if (!Array.isArray(items) || items.length > MAX_ITEMS) return null;
  const visible = new Map();
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    if (item.readable !== true || (item.visible !== undefined && item.visible !== true) ||
        item.boardId !== boardId ||
        (item.guildId !== undefined && item.guildId !== guildId) ||
        (item.lineageId !== undefined && item.lineageId !== lineageId)) continue;
    if (!validId(item.id) || visible.has(item.id)) return null;
    visible.set(item.id, item);
  }
  return visible;
}

function observations(snapshot) {
  if (snapshot?.authorized !== true || !validId(snapshot.guildId) ||
      !validId(snapshot.boardId) || !validId(snapshot.lineageId)) return null;
  const rows = readableItems(snapshot.rows, snapshot);
  const relations = readableItems(snapshot.relations, snapshot);
  if (!rows || !relations) return null;

  // Reading positions disambiguate repeated names without counting hidden rows.
  let position = 0;
  for (const [id, { label }] of rows) {
    if (typeof label !== "string" || label.length > 1024 || !label.trim()) return null;
    rows.set(id, { id, label, position: ++position });
  }
  for (const { sourceId, destinationId, meaning } of relations.values()) {
    if ((sourceId != null && !validId(sourceId)) || (destinationId != null && !validId(destinationId)) ||
        (meaning != null && (typeof meaning !== "string" || meaning.length > 4096))) return null;
  }
  return { rows, relations };
}

function describe({ rows, relations }, rowId, direction, relationId) {
  const edge = relations.get(relationId);
  if (!edge || (direction !== "incoming" && direction !== "outgoing")) return unavailable();
  const outgoing = direction === "outgoing";
  if ((outgoing ? edge.sourceId : edge.destinationId) !== rowId) return unavailable();
  const endpoint = rows.get(outgoing ? edge.destinationId : edge.sourceId);
  if (!endpoint) return unavailable();
  return { status: "ready", direction, relationId, endpoint, meaning: edge.meaning ?? null };
}

/**
 * Pass a fresh, already authorized outline snapshot to every call. Rows and
 * relations have boardId, readable and stable id. Only explicit sourceId and
 * destinationId observations link rows. Labels and optional authored meaning
 * are plain text from the current projection (T7 research and ADR 0400 §5).
 *
 * Start on a row, list again after updates, visit a returned incoming/outgoing
 * item or go back. Replace the prior presentation on every result. Refreshes
 * keep the restored control while it leads to the same endpoint. Otherwise
 * focus falls back to its row, then the outline heading.
 */
export function createOutlineRelationWalk({ historyLimit = 32 } = {}) {
  if (!Number.isInteger(historyLimit) || historyLimit < 1 || historyLimit > 64) {
    throw new RangeError("Relation history must hold 1 to 64 visits");
  }
  const history = [];
  let scope = null;
  let current = null;

  function clear() {
    history.length = 0;
    scope = null;
    current = null;
  }

  function revalidate(view, target) {
    if (!view.rows.has(target.rowId)) return null;
    if (!target.relationId) return target;
    const { rowId, direction, relationId, endpointId } = target;
    if (describe(view, rowId, direction, relationId).endpoint?.id !== endpointId) {
      return { rowId };
    }
    return target;
  }

  function refresh(snapshot) {
    const sameScope = scope && scope.guildId === snapshot?.guildId &&
      scope.boardId === snapshot.boardId && scope.lineageId === snapshot.lineageId;
    const view = sameScope ? observations(snapshot) : null;
    if (!view) {
      clear();
      return { fallback: unavailable() };
    }
    if (!current) return { view, fallback: unavailable() };
    current = revalidate(view, current);
    return current ? { view } : { view, fallback: heading() };
  }

  function present(view) {
    const { rowId, direction, relationId } = current;
    const row = view.rows.get(rowId);
    const incoming = [];
    const outgoing = [];
    for (const edge of view.relations.values()) {
      // Independent tests keep a self reference reachable in both lists.
      if (edge.sourceId === rowId) outgoing.push(describe(view, rowId, "outgoing", edge.id));
      if (edge.destinationId === rowId) incoming.push(describe(view, rowId, "incoming", edge.id));
    }
    const focus = relationId
      ? { kind: "relation", rowId, direction, relationId }
      : { kind: "row", rowId };
    return { status: "ready", row, incoming, outgoing, focus, canReturn: history.length > 0 };
  }

  return {
    start(snapshot, rowId) {
      clear();
      const view = observations(snapshot);
      if (!view?.rows.has(rowId)) return unavailable();
      const { guildId, boardId, lineageId } = snapshot;
      scope = { guildId, boardId, lineageId };
      current = { rowId };
      return present(view);
    },

    list(snapshot) {
      const { view, fallback } = refresh(snapshot);
      return fallback ?? present(view);
    },

    visit(snapshot, choice) {
      const { view, fallback } = refresh(snapshot);
      if (fallback) return fallback;
      if (choice?.status !== "ready") return unavailable();
      const { rowId } = current;
      const { direction, relationId } = choice;
      const item = describe(view, rowId, direction, relationId);
      if (item.status !== "ready" || item.endpoint.id !== choice.endpoint?.id) return unavailable();

      // Retain only navigation identity. Never cache a snapshot, name or meaning.
      if (history.length === historyLimit) history.shift();
      history.push({ rowId, direction, relationId, endpointId: item.endpoint.id });
      current = { rowId: item.endpoint.id };
      return present(view);
    },

    back(snapshot) {
      const { view, fallback } = refresh(snapshot);
      if (!view || !history.length) return fallback ?? unavailable();
      current = revalidate(view, history.pop());
      return current ? present(view) : heading();
    },
  };
}
