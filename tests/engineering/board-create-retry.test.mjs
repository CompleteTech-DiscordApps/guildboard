import assert from "node:assert/strict";
import { test } from "node:test";
import {
  inspectBoardInventory,
  runBoardCreateRetryScenario,
} from "../support/board-create-retry.mjs";

function createMemoryAdapters() {
  const boards = [];
  const defaultLinks = [];
  const receipts = new Map();
  const state = () => ({
    boards: boards.map((board) => ({ ...board })),
    defaultLinks: defaultLinks.map((link) => ({ ...link })),
  });

  return {
    state,
    adapters: {
      async create({ actor, guildId, channelId, boardId, name, operationId, transportRequestId }) {
        if (actor.role === "viewer") return { ok: false, code: "FORBIDDEN" };
        const key = `${guildId}\u0000${actor.userId}\u0000board.create\u0000${operationId}`;
        const digest = `${boardId}\u0000${name}`;
        const existing = receipts.get(key);
        if (existing) {
          if (existing.digest !== digest) return { ok: false, code: "IDEMPOTENCY_CONFLICT" };
          return { ok: true, boardId: existing.boardId, transportRequestId };
        }
        if (boards.some((board) => board.guildId === guildId && board.id === boardId)) {
          return { ok: false, code: "CONFLICT" };
        }
        boards.push({ id: boardId, guildId, name });
        defaultLinks.push({
          guildId,
          channelId,
          boardId,
        });
        receipts.set(key, { digest, boardId });
        return { ok: true, boardId, transportRequestId };
      },
      async list({ actor, guildId }) {
        return boards
          .filter((board) => board.guildId === guildId && actor.guildIds.includes(guildId))
          .map((board) => ({ ...board }));
      },
      async readInventory() {
        return state();
      },
    },
  };
}

test("board creation retry preserves identity, scope and default links", async () => {
  const memory = createMemoryAdapters();
  const result = await runBoardCreateRetryScenario({
    adapters: memory.adapters,
    seed: "guildboard-create-retry-v1",
  });

  assert.notEqual(
    result.requests.first.transportRequestId,
    result.requests.retry.transportRequestId,
  );
  assert.deepEqual(result.responses.first, { delivered: false, reason: "response-lost" });
  assert.deepEqual(result.responses.retry, {
    ok: true,
    boardId: result.ids.originalBoardId,
    transportRequestId: result.requests.retry.transportRequestId,
  });
  assert.deepEqual(result.responses.changed, { ok: false, code: "IDEMPOTENCY_CONFLICT" });
  assert.equal(result.responses.distinct.ok, true);
  assert.equal(result.responses.otherGuild.ok, true);
  assert.deepEqual(result.responses.viewer, { ok: false, code: "FORBIDDEN" });
  assert.equal(result.responses.retry.boardId, result.responses.otherGuild.boardId);
  assert.equal(result.ids.originalBoardId, result.ids.otherGuildBoardId);

  assert.equal(result.observations.afterFirst.originalIdCount, 1);
  assert.equal(result.observations.afterRetry.boardCount, 1);
  assert.equal(result.observations.afterRetry.originalIdCount, 1);
  assert.equal(result.observations.afterRetry.defaultLinkCount, 1);
  assert.equal(result.observations.afterChanged.inventoryUnchanged, true);
  assert.equal(result.observations.afterDistinct.sameNameCount, 2);
  assert.equal(result.observations.afterOtherGuild.originalGuildCount, 2);
  assert.equal(result.observations.afterOtherGuild.otherGuildCount, 1);
  assert.equal(result.observations.afterViewer.inventoryUnchanged, true);

  assert.equal(result.lists.originalGuild.length, 2);
  assert.equal(result.lists.otherGuild.length, 1);
  assert.ok(result.lists.originalGuild.every((board) => board.guildId === result.ids.guildId));
  assert.ok(result.lists.otherGuild.every((board) => board.guildId === result.ids.otherGuildId));
  assert.deepEqual(memory.state(), result.observations.afterViewer.inventory);
});

test("independent inventory observer catches duplicate rows with the same claimed ID", () => {
  const inventory = {
    boards: [
      { guildId: "guild-a", id: "board-a", name: "Studio" },
      { guildId: "guild-a", id: "board-a", name: "Studio" },
    ],
    defaultLinks: [
      { guildId: "guild-a", channelId: "channel-home", boardId: "board-a" },
      { guildId: "guild-a", channelId: "channel-home", boardId: "board-a" },
    ],
  };

  const observed = inspectBoardInventory(inventory, {
    guildId: "guild-a",
    boardId: "board-a",
    channelId: "channel-home",
  });
  const firstResponse = { ok: true, boardId: "board-a" };
  const retryResponse = { ok: true, boardId: "board-a" };
  assert.equal(firstResponse.boardId, retryResponse.boardId);
  assert.equal(observed.originalIdCount, 2);
  assert.equal(observed.defaultLinkCount, 2);
  assert.equal(observed.duplicateDetected, true);
});

test("inventory comparisons ignore row and property order but retain duplicates", async () => {
  const memory = createMemoryAdapters();
  let reads = 0;
  const adapters = {
    ...memory.adapters,
    async readInventory() {
      const inventory = memory.state();
      reads += 1;
      if (reads % 2 === 0) {
        for (const key of ["boards", "defaultLinks"]) {
          inventory[key] = inventory[key]
            .reverse()
            .map((row) => Object.fromEntries(Object.entries(row).reverse()));
        }
      }
      return inventory;
    },
  };
  const result = await runBoardCreateRetryScenario({ adapters });
  assert.equal(result.observations.afterChanged.inventoryUnchanged, true);
  assert.equal(result.observations.afterViewer.inventoryUnchanged, true);

  const duplicateMemory = createMemoryAdapters();
  let duplicateReads = 0;
  const duplicateAdapters = {
    ...duplicateMemory.adapters,
    async readInventory() {
      const inventory = duplicateMemory.state();
      duplicateReads += 1;
      if (duplicateReads === 6) inventory.defaultLinks.push({ ...inventory.defaultLinks[0] });
      return inventory;
    },
  };
  const duplicateResult = await runBoardCreateRetryScenario({ adapters: duplicateAdapters });
  assert.equal(duplicateResult.observations.afterViewer.inventoryUnchanged, false);
});
