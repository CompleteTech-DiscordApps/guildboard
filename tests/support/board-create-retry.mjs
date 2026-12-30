import { isDeepStrictEqual } from "node:util";

const freeze = (value) => Object.freeze(value);

function requireAdapters(adapters) {
  if (
    !adapters ||
    typeof adapters.create !== "function" ||
    typeof adapters.list !== "function" ||
    typeof adapters.readInventory !== "function"
  ) {
    throw new TypeError("Board create retry adapters must provide create, list and readInventory");
  }
}

function copyInventory(inventory) {
  if (!inventory || !Array.isArray(inventory.boards) || !Array.isArray(inventory.defaultLinks)) {
    throw new TypeError("Inventory reader must return boards and defaultLinks arrays");
  }
  return freeze({
    boards: freeze(inventory.boards.map((board) => freeze({ ...board }))),
    defaultLinks: freeze(inventory.defaultLinks.map((link) => freeze({ ...link }))),
  });
}

function sameInventory(left, right) {
  const sameRows = (a, b) => {
    if (a.length !== b.length) return false;
    const remaining = [...b];
    return a.every((row) => {
      const index = remaining.findIndex((candidate) => isDeepStrictEqual(row, candidate));
      if (index === -1) return false;
      remaining.splice(index, 1);
      return true;
    });
  };
  return sameRows(left.boards, right.boards) && sameRows(left.defaultLinks, right.defaultLinks);
}

/** Deterministic synthetic identities for isolated board-create scenario runs. */
export function seedBoardCreateRetryActors(seed = "board-create-retry") {
  if (typeof seed !== "string" || seed.length === 0) throw new TypeError("A non-empty seed is required");
  const guildId = `${seed}:guild-primary`;
  const otherGuildId = `${seed}:guild-secondary`;
  return freeze({
    guildId,
    otherGuildId,
    creator: freeze({ userId: `${seed}:creator`, role: "configure", guildIds: freeze([guildId]) }),
    viewer: freeze({ userId: `${seed}:viewer`, role: "viewer", guildIds: freeze([guildId]) }),
    otherGuildCreator: freeze({
      userId: `${seed}:secondary-creator`,
      role: "configure",
      guildIds: freeze([otherGuildId]),
    }),
  });
}

/** Count matching rows without trusting adapter replies or deduplicating IDs. */
export function inspectBoardInventory(inventory, { guildId, boardId, channelId } = {}) {
  const snapshot = copyInventory(inventory);
  const boardRows = snapshot.boards.filter(
    (board) => board.guildId === guildId && board.id === boardId,
  );
  const defaultLinks = snapshot.defaultLinks.filter(
    (link) =>
      link.guildId === guildId &&
      link.boardId === boardId &&
      (channelId === undefined || link.channelId === channelId),
  );
  return freeze({
    originalIdCount: boardRows.length,
    defaultLinkCount: defaultLinks.length,
    duplicateDetected: boardRows.length > 1 || defaultLinks.length > 1,
  });
}

/**
 * Run an offline create/retry scenario through injected semantic adapters.
 * The independent inventory reader is the source for all state observations.
 */
export async function runBoardCreateRetryScenario({ adapters, seed = "board-create-retry" } = {}) {
  requireAdapters(adapters);
  const actors = seedBoardCreateRetryActors(seed);
  const ids = freeze({
    guildId: actors.guildId,
    otherGuildId: actors.otherGuildId,
    originalBoardId: `${seed}:board-original`,
    distinctBoardId: `${seed}:board-distinct`,
    // Deliberately collide across tenants to prove every lookup is guild scoped.
    otherGuildBoardId: `${seed}:board-original`,
    operationId: `${seed}:operation-original`,
    distinctOperationId: `${seed}:operation-distinct`,
  });

  const request = (overrides) => freeze({ ...overrides });
  const requests = {
    first: request({
      actor: actors.creator,
      guildId: actors.guildId,
      channelId: "channel-home",
      boardId: ids.originalBoardId,
      name: "Studio",
      operationId: ids.operationId,
      transportRequestId: `${seed}:transport-first`,
    }),
    retry: request({
      actor: actors.creator,
      guildId: actors.guildId,
      channelId: "channel-home",
      boardId: ids.originalBoardId,
      name: "Studio",
      operationId: ids.operationId,
      transportRequestId: `${seed}:transport-retry`,
    }),
    changed: request({
      actor: actors.creator,
      guildId: actors.guildId,
      channelId: "channel-home",
      boardId: ids.originalBoardId,
      name: "Renamed Studio",
      operationId: ids.operationId,
      transportRequestId: `${seed}:transport-changed`,
    }),
    distinct: request({
      actor: actors.creator,
      guildId: actors.guildId,
      channelId: "channel-other",
      boardId: ids.distinctBoardId,
      name: "Studio",
      operationId: ids.distinctOperationId,
      transportRequestId: `${seed}:transport-distinct`,
    }),
    otherGuild: request({
      actor: actors.otherGuildCreator,
      guildId: actors.otherGuildId,
      channelId: "channel-home",
      boardId: ids.otherGuildBoardId,
      name: "Studio",
      operationId: `${seed}:operation-secondary`,
      transportRequestId: `${seed}:transport-secondary`,
    }),
    viewer: request({
      actor: actors.viewer,
      guildId: actors.guildId,
      channelId: "channel-viewer",
      boardId: `${seed}:board-viewer-denied`,
      name: "Denied Studio",
      operationId: `${seed}:operation-viewer`,
      transportRequestId: `${seed}:transport-viewer`,
    }),
  };

  const observe = async () => copyInventory(await adapters.readInventory());
  const responses = {};
  const observations = {};

  await adapters.create(requests.first);
  // The create has completed, but the first transport response is lost in flight.
  responses.first = freeze({ delivered: false, reason: "response-lost" });
  observations.afterFirst = await observe();
  responses.retry = await adapters.create(requests.retry);
  observations.afterRetry = await observe();
  responses.changed = await adapters.create(requests.changed);
  observations.afterChanged = await observe();
  responses.distinct = await adapters.create(requests.distinct);
  observations.afterDistinct = await observe();
  responses.otherGuild = await adapters.create(requests.otherGuild);
  observations.afterOtherGuild = await observe();

  const beforeViewer = observations.afterOtherGuild;
  responses.viewer = await adapters.create(requests.viewer);
  observations.afterViewer = await observe();

  const count = (inventory, predicate) => inventory.boards.filter(predicate).length;
  const originalBoard = (board) => board.guildId === ids.guildId && board.id === ids.originalBoardId;
  const originalGuildBoard = (board) => board.guildId === ids.guildId;
  const otherGuildBoard = (board) => board.guildId === ids.otherGuildId;
  const sameName = (board) => board.guildId === ids.guildId && board.name === "Studio";
  const linkCount = observations.afterRetry.defaultLinks.filter(
    (link) =>
      link.guildId === ids.guildId &&
      link.channelId === requests.first.channelId &&
      link.boardId === ids.originalBoardId,
  ).length;

  const lists = {
    originalGuild: await adapters.list({ actor: actors.creator, guildId: ids.guildId }),
    otherGuild: await adapters.list({ actor: actors.otherGuildCreator, guildId: ids.otherGuildId }),
  };
  observations.afterRetry = freeze({
    inventory: observations.afterRetry,
    boardCount: count(observations.afterRetry, originalBoard),
    originalIdCount: inspectBoardInventory(observations.afterRetry, {
      guildId: ids.guildId,
      boardId: ids.originalBoardId,
    }).originalIdCount,
    defaultLinkCount: linkCount,
  });
  observations.afterChanged = freeze({
    inventory: observations.afterChanged,
    inventoryUnchanged: sameInventory(observations.afterChanged, observations.afterRetry.inventory),
  });
  observations.afterDistinct = freeze({
    inventory: observations.afterDistinct,
    sameNameCount: count(observations.afterDistinct, sameName),
  });
  observations.afterOtherGuild = freeze({
    inventory: observations.afterOtherGuild,
    originalGuildCount: count(observations.afterOtherGuild, originalGuildBoard),
    otherGuildCount: count(observations.afterOtherGuild, otherGuildBoard),
  });
  observations.afterViewer = freeze({
    inventory: observations.afterViewer,
    inventoryUnchanged: sameInventory(observations.afterViewer, beforeViewer),
  });
  observations.afterFirst = freeze({
    inventory: observations.afterFirst,
    originalIdCount: inspectBoardInventory(observations.afterFirst, {
      guildId: ids.guildId,
      boardId: ids.originalBoardId,
    }).originalIdCount,
  });

  return freeze({
    actors,
    ids,
    requests: freeze(requests),
    responses: freeze(responses),
    observations: freeze(observations),
    lists: freeze(lists),
  });
}
