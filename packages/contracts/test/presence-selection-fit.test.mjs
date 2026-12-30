const test = (_name, fn) => fn();
const assert = {
  equal(actual, expected, message) {
    if (!Object.is(actual, expected)) throw new Error(message || `Expected ${expected}, got ${actual}`);
  },
};
import {
  DEFAULT_MAX_SELECTION,
  DEFAULT_SMALL_MESSAGE_BYTES,
  parsePresenceUpdateV1,
  validatePresenceBroadcastV1,
  validatePresenceExpiredV1,
  validatePresenceUpdateV1,
} from "@guildboard/contracts";

const boardId = "00000000-0000-0000-0000-000000000001";
const actorUserId = "12345678901234567890";
const selectedElementIds = Array.from(
  { length: DEFAULT_MAX_SELECTION },
  (_, index) => `00000000-0000-0000-0000-${String(index + 1).padStart(12, "0")}`,
);
const bytes = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
const update = (cursor, ids = selectedElementIds) => ({
  version: 1,
  type: "presence.update",
  boardId,
  cursor,
  selectedElementIds: ids,
});

test("maximum selection fits the update parser for null and populated cursors", () => {
  for (const cursor of [null, { x: 1234.5, y: -6789.25 }]) {
    const message = update(cursor);
    const encodedBytes = bytes(message);
    assert.equal(validatePresenceUpdateV1(message), true);
    assert.equal(encodedBytes <= DEFAULT_SMALL_MESSAGE_BYTES, true, `UTF-8 bytes: ${encodedBytes}`);
    assert.equal(parsePresenceUpdateV1(JSON.stringify(message)).ok, true, `UTF-8 bytes: ${encodedBytes}`);

    const broadcast = {
      version: 1,
      type: "presence.state",
      boardId,
      actorUserId,
      cursor,
      selectedElementIds,
    };
    assert.equal(actorUserId.length, 20);
    assert.equal(validatePresenceBroadcastV1(broadcast), true);
  }
});

test("selection count and uniqueness bounds are independent of the byte budget", () => {
  const oneExtra = update(null, [...selectedElementIds, "00000000-0000-0000-0000-000000000101"]);
  assert.equal(validatePresenceUpdateV1(oneExtra), false);
  assert.equal(parsePresenceUpdateV1(JSON.stringify(oneExtra)).ok, false);

  const duplicateAtTail = update(null, [...selectedElementIds.slice(0, -1), selectedElementIds[0]]);
  assert.equal(validatePresenceUpdateV1(duplicateAtTail), false);
  assert.equal(parsePresenceUpdateV1(JSON.stringify(duplicateAtTail)).ok, false);

  const empty = update(null, []);
  assert.equal(bytes(empty) <= DEFAULT_SMALL_MESSAGE_BYTES, true);
  assert.equal(validatePresenceUpdateV1(empty), true);
  assert.equal(parsePresenceUpdateV1(JSON.stringify(empty)).ok, true);

  const cursorOnly = update({ x: 0, y: 0 }, []);
  assert.equal(bytes(cursorOnly) <= DEFAULT_SMALL_MESSAGE_BYTES, true);
  assert.equal(validatePresenceUpdateV1(cursorOnly), true);
  assert.equal(parsePresenceUpdateV1(JSON.stringify(cursorOnly)).ok, true);
});

test("presence leave keeps its separate closed shape", () => {
  const leave = { version: 1, type: "presence.leave", boardId, actorUserId };
  assert.equal(validatePresenceExpiredV1(leave), true);
  assert.equal(validatePresenceExpiredV1({ ...leave, cursor: null }), false);
  assert.equal(validatePresenceExpiredV1({ ...leave, selectedElementIds: [] }), false);
});
