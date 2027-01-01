const UPDATE_TYPES = new Set(["write", "clear", "hide", "show", "remount", "board-change"]);
const VISIBILITIES = new Set(["visible", "visually-hidden", "hidden"]);
const POLITENESS = new Set(["polite", "assertive"]);
const MAX_UPDATES = 10_000;

function requireText(value, name) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${name} must be a nonempty string`);
  }
  return value;
}

function requireUpdate(update, position) {
  if (!update || typeof update !== "object" || Array.isArray(update)) {
    throw new TypeError(`Update ${position} must be an object`);
  }
  if (!UPDATE_TYPES.has(update.type)) throw new TypeError(`Update ${position} has an unknown type`);
  requireText(update.boardId, `Update ${position} boardId`);
  if (update.type === "board-change") return;
  requireText(update.regionId, `Update ${position} regionId`);
  requireText(update.mountId, `Update ${position} mountId`);
  if (update.visibility !== undefined && !VISIBILITIES.has(update.visibility)) {
    throw new TypeError(`Update ${position} has an invalid visibility`);
  }
  if (update.type === "write") {
    if (typeof update.text !== "string") throw new TypeError(`Update ${position} text must be a string`);
    if (update.eventId !== undefined && (typeof update.eventId !== "string" || update.eventId.trim().length === 0)) {
      throw new TypeError(`Update ${position} eventId must be a nonempty string when provided`);
    }
    if (update.politeness !== undefined && !POLITENESS.has(update.politeness)) {
      throw new TypeError(`Update ${position} has invalid politeness`);
    }
  }
}

/**
 * Classify ordered synthetic live-region DOM writes by their explicit logical
 * event IDs. The result retains positions, IDs and counts, never message text;
 * it describes writes and does not predict what any assistive technology says.
 */
export function analyzeLiveRegionDuplicates(updates) {
  if (!Array.isArray(updates)) throw new TypeError("Updates must be an array");
  if (updates.length > MAX_UPDATES) throw new RangeError(`At most ${MAX_UPDATES} updates are supported`);
  updates.forEach(requireUpdate);

  const seenEvents = new Map();
  const regionState = new Map();
  const positions = [];
  const counts = {
    writes: 0,
    attributedWrites: 0,
    unattributedWrites: 0,
    freshActions: 0,
    mirrorDuplicates: 0,
    staleReplays: 0,
    clears: 0,
    hides: 0,
    shows: 0,
    remounts: 0,
    boardChanges: 0,
  };
  let currentBoardId = null;

  for (let index = 0; index < updates.length; index += 1) {
    const update = updates[index];
    const position = index + 1;
    if (update.type === "board-change") {
      currentBoardId = update.boardId;
      regionState.clear();
      counts.boardChanges += 1;
      positions.push({ position, type: update.type, boardId: currentBoardId });
      continue;
    }

    if (currentBoardId !== update.boardId) {
      currentBoardId = update.boardId;
      regionState.clear();
    }
    const regionKey = `${update.boardId}\u0000${update.regionId}`;
    const prior = regionState.get(regionKey);
    const visibility = update.visibility ?? prior?.visibility ?? "visible";
    const base = {
      position,
      type: update.type,
      boardId: update.boardId,
      regionId: update.regionId,
      mountId: update.mountId,
      visibility,
    };

    if (update.type === "write") {
      counts.writes += 1;
      const eventId = update.eventId ?? null;
      let classification;
      if (eventId === null) {
        classification = "unattributed";
        counts.unattributedWrites += 1;
      } else {
        counts.attributedWrites += 1;
        const eventKey = `${update.boardId}\u0000${eventId}`;
        const deliveries = seenEvents.get(eventKey) ?? new Set();
        if (deliveries.has(update.regionId)) {
          classification = "stale-replay";
          counts.staleReplays += 1;
        } else if (deliveries.size > 0) {
          classification = "mirror-duplicate";
          counts.mirrorDuplicates += 1;
        } else {
          classification = "fresh-action";
          counts.freshActions += 1;
        }
        deliveries.add(update.regionId);
        seenEvents.set(eventKey, deliveries);
      }
      regionState.set(regionKey, { mountId: update.mountId, visibility });
      positions.push({
        ...base,
        eventId,
        classification,
        politeness: update.politeness ?? null,
      });
      continue;
    }

    if (update.type === "clear") counts.clears += 1;
    if (update.type === "hide") counts.hides += 1;
    if (update.type === "show") counts.shows += 1;
    if (update.type === "remount") counts.remounts += 1;
    const nextVisibility = update.type === "hide"
      ? "hidden"
      : update.type === "show"
        ? (update.visibility === "hidden" ? "visible" : (update.visibility ?? "visible"))
        : visibility;
    regionState.set(regionKey, { mountId: update.mountId, visibility: nextVisibility });
    positions.push({ ...base, visibility: nextVisibility });
  }

  return { positions, counts };
}
