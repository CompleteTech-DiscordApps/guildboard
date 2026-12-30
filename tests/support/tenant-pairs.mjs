import { createDiscordFixtures } from "./discord.mjs";
import { createTestIdSource } from "./ids.mjs";

const OPTION_KEYS = new Set(["seed", "namespace", "maxIssued"]);

function readOptions(options) {
  if (options === undefined) return {};
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Invalid tenant-pair options");
  }
  const prototype = Object.getPrototypeOf(options);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Invalid tenant-pair options");
  }
  for (const key of Reflect.ownKeys(options)) {
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (typeof key !== "string" || !OPTION_KEYS.has(key) || !descriptor || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError("Invalid tenant-pair options");
    }
  }
  return options;
}

function freezeRecord(record) {
  Object.freeze(record.actorObservation);
  return Object.freeze(record);
}

/** Build a detached, deterministic set of tenant and board observations. */
export function createTenantPairs(options = undefined) {
  const ids = createTestIdSource(readOptions(options));
  const fixture = createDiscordFixtures();
  const pairs = [
    ["subject", fixture.boards.subject, fixture.actors.viewer],
    ["secondBoard", fixture.boards.second, fixture.actors.editor],
    ["foreign", fixture.boards.foreign, fixture.actors.foreign],
  ];

  // Build the whole result before returning so bounded-source exhaustion never
  // exposes a partial set to callers.
  return Object.fromEntries(
    pairs.map(([scope, board, actor]) => [
      scope,
      freezeRecord({
        scope,
        guildId: board.guildId,
        boardId: board.id,
        assetId: board.assetId,
        receiptId: board.receiptId,
        lineageId: board.lineageId,
        operationId: ids.nextUuid(),
        actorObservation: { id: actor.id, role: actor.role },
      }),
    ]),
  );
}
