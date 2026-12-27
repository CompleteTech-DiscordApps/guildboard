import assert from "node:assert/strict";
import test from "node:test";
import { PresenceRoom, type PresencePeer } from "../src/presence.js";

const board = "00000000-0000-0000-0000-000000000001";
const update = (x = 1) =>
  JSON.stringify({
    version: 1,
    type: "presence.update",
    boardId: board,
    cursor: { x, y: 0 },
    selectedElementIds: [],
  });
function setup() {
  let now = 0;
  const denied = new Set<string>();
  const sent: string[] = [];
  const closed: string[] = [];
  const room = new PresenceRoom(
    {
      guildId: "1",
      boardId: board,
      maxPeers: 4,
      userMessages: 20,
      userBytes: 10000,
      boardMessages: 30,
      boardBytes: 20000,
    },
    () => now,
    (peer, frame, send) => {
      if (denied.has(peer.id)) return false;
      send(frame);
      return true;
    },
  );
  const peer = (id: string, userId: string): PresencePeer => ({
    id,
    userId,
    guildId: "1",
    boardId: board,
    send: (s) => sent.push(`${id}:${s}`),
    close: () => closed.push(id),
  });
  const a = peer("a", "1"),
    b = peer("b", "2"),
    c = peer("c", "1");
  room.join(a);
  room.join(b);
  room.join(c);
  return {
    room,
    a,
    b,
    c,
    sent,
    closed,
    denied,
    time: (n: number) => {
      now = n;
    },
  };
}

test("validated admission, fresh authorization, scope and refusals have no effects", () => {
  const { room, a, b, sent, denied } = setup();
  denied.add("a");
  assert.equal(room.publish("a", update()), false);
  denied.delete("a");
  assert.equal(
    room.publish("a", JSON.stringify({ ...JSON.parse(update()), actorUserId: a.userId })),
    false,
  );
  assert.equal(
    room.publish("a", update().replace(board, "00000000-0000-0000-0000-000000000002")),
    false,
  );
  assert.equal(room.publish("a", "{"), false);
  room.flush("b");
  assert.deepEqual(sent, []);
  assert.equal(room.publish("a", update()), true);
  denied.add("b");
  room.flush("b");
  assert.deepEqual(sent, []);
  denied.delete("b");
  assert.equal(room.publish("a", update(2)), true);
  room.flush("b");
  assert.match(sent[0]!, /"x":2/);
  assert.equal(room.join({ ...b, id: "foreign", guildId: "2" }), false);
});

test("rolling limit, ownership, coalescing and expiry", () => {
  const { room, sent, time } = setup();
  for (let i = 0; i < 15; i++) assert.equal(room.publish("a", update(i)), true);
  assert.equal(room.publish("a", update(99)), false);
  room.flush("b");
  assert.equal(sent.length, 1);
  assert.match(sent[0]!, /"x":14/);
  time(1000);
  assert.equal(room.publish("c", update(55)), true);
  room.disconnect("a");
  room.flush("b");
  assert.match(sent[1]!, /"x":55/);
  time(10999);
  room.expire();
  room.flush("b");
  assert.equal(sent.length, 2);
  time(11000);
  room.expire();
  room.flush("b");
  assert.match(sent[2]!, /presence.leave/);
});

test("backpressure drops presence first and overflow closes only slow consumer", () => {
  const { room, sent, closed } = setup();
  room.publish("a", update());
  room.backpressure("b", true);
  room.flush("b");
  assert.deepEqual(sent, []);
  room.backpressure("b", false);
  assert.equal(room.enqueueDurable("b", "x".repeat(1024 * 1024)), true);
  assert.equal(room.enqueueDurable("b", "x"), false);
  assert.deepEqual(closed, ["b"]);
  assert.equal(room.enqueueDurable("c", "event"), true);
  room.flush("c");
  assert.ok(sent.some((s) => s === "c:event"));
});

test("send and authority failures fail closed and force recovery for durable data", () => {
  const { room, denied, closed } = setup();
  assert.equal(room.enqueueDurable("b", "event"), true);
  denied.add("b");
  room.flush("b");
  assert.deepEqual(closed, ["b"]);
});

test("board and user budgets reject without consuming other budgets", () => {
  let now = 0;
  const room = new PresenceRoom(
    {
      guildId: "1",
      boardId: board,
      maxPeers: 3,
      userMessages: 1,
      userBytes: 4096,
      boardMessages: 2,
      boardBytes: 8192,
    },
    () => now,
    (_p, f, send) => {
      send(f);
      return true;
    },
  );
  const peer = (id: string, userId: string): PresencePeer => ({
    id,
    userId,
    guildId: "1",
    boardId: board,
    send: () => {},
    close: () => {},
  });
  room.join(peer("a", "1"));
  room.join(peer("b", "1"));
  room.join(peer("c", "2"));
  assert.equal(room.publish("a", update()), true);
  assert.equal(room.publish("b", update()), false);
  assert.equal(room.publish("c", update()), true);
  now = 1000;
  assert.equal(room.publish("b", update()), true);
});

test("transport exceptions close durable delivery and leave a recovery signal", () => {
  const closed: number[] = [];
  const room = new PresenceRoom(
    {
      guildId: "1",
      boardId: board,
      maxPeers: 1,
      userMessages: 1,
      userBytes: 4096,
      boardMessages: 1,
      boardBytes: 4096,
    },
    () => 0,
    (_p, frame, send) => {
      send(frame);
      return true;
    },
  );
  room.join({
    id: "a",
    userId: "1",
    guildId: "1",
    boardId: board,
    send: () => {
      throw Error("failed");
    },
    close: (code) => closed.push(code),
  });
  assert.equal(room.enqueueDurable("a", "event"), true);
  room.flush("a");
  assert.deepEqual(closed, [1008]);
});

test("current-owner disconnect sends leave only to recipients that saw state", () => {
  const { room, sent } = setup();
  room.publish("a", update());
  room.flush("b");
  room.disconnect("a");
  room.flush("b");
  room.flush("c");
  assert.equal(sent.length, 2);
  assert.match(sent[1]!, /presence.leave/);
});

test("new publication supersedes an unsent leave", () => {
  const { room, sent } = setup();
  room.publish("a", update());
  room.flush("b");
  room.disconnect("a");
  room.publish("c", update(42));
  room.flush("b");
  assert.equal(sent.length, 2);
  assert.match(sent[1]!, /"x":42/);
});

test("forged identity cannot renew or take over presence", () => {
  const { room, sent, time } = setup();
  room.publish("a", update());
  room.flush("b");
  time(9999);
  const forged = JSON.stringify({ ...JSON.parse(update(9)), actorUserId: "1" });
  assert.equal(room.publish("a", forged), false);
  assert.equal(room.publish("c", forged), false);
  time(10000);
  room.expire();
  room.flush("b");
  assert.equal(sent.length, 2);
  assert.match(sent[1]!, /presence.leave/);
});
