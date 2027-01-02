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
function setup(
  beforeSend?: (frame: string) => void,
  budgets: { userBytes?: number; boardBytes?: number } = {},
  afterSend?: () => void,
) {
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
      ...budgets,
    },
    () => now,
    (peer, frame, send) => {
      if (denied.has(peer.id)) return false;
      if (frame) beforeSend?.(frame);
      send(frame);
      if (frame) afterSend?.();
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

test("a denied join reserves neither the socket ID nor the last room slot", () => {
  const { room, b, denied, sent, closed } = setup();
  const last = { ...b, id: "last", userId: "3" };
  denied.add(last.id);
  assert.equal(room.join(last), false);
  denied.delete(last.id);
  assert.equal(room.publish(last.id, update()), false);
  assert.equal(room.join(last), true);
  assert.equal(room.join({ ...last, id: "extra" }), false);
  assert.deepEqual(sent, []);
  assert.deepEqual(closed, []);
});

test("revoking the publisher before release suppresses both state and leave", () => {
  const { room, a, b, denied, sent, closed } = setup();
  assert.equal(room.publish(a.id, update()), true);
  denied.add(a.id);
  room.flush(b.id);
  assert.deepEqual(sent, []);
  room.disconnect(a.id);
  room.flush(b.id);
  assert.deepEqual(sent, []);
  assert.deepEqual(closed, []);
});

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

for (const budget of ["userBytes", "boardBytes"]) {
  test(`updates dropped by ${budget} still count toward the socket limit`, () => {
    const { room, sent, time } = setup(undefined, { [budget]: 2 * Buffer.byteLength(update()) });
    assert.equal(room.publish("a", update(1)), true);
    // Only one more single-digit cursor fits in the shared budget.
    for (let i = 0; i < 14; i++) assert.equal(room.publish("a", update(10)), false);
    time(999);
    assert.equal(room.publish("a", update(2)), false);
    room.flush("b");
    assert.equal(sent.length, 1);
    assert.match(sent[0]!, /"x":1,/);

    // A second socket for the same user can still spend the remaining bytes.
    assert.equal(room.publish("c", update(3)), true);
    time(1000);
    assert.equal(room.publish("a", update(4)), true);
    room.flush("b");
    assert.match(sent[1]!, /"x":4,/);
  });
}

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

test("backpressure during a batch preserves the durable tail until drain", () => {
  const { room, b, sent } = setup();
  b.send = (frame) => {
    sent.push(frame);
    if (frame === "first") room.backpressure("b", true);
  };
  room.enqueueDurable("b", "first");
  room.enqueueDurable("b", "second");
  room.flush("b");
  assert.deepEqual(sent, ["first"]);
  room.backpressure("b", false);
  room.flush("b");
  assert.deepEqual(sent, ["first", "second"]);
  assert.equal(room.enqueueDurable("b", "x".repeat(1024 * 1024)), true);
});

test("paused frames still count towards the durable byte cap", () => {
  const { room, b, closed } = setup();
  b.send = () => room.backpressure("b", true);
  room.enqueueDurable("b", "first");
  room.enqueueDurable("b", "second");
  room.flush("b");
  assert.equal(room.enqueueDurable("b", "x".repeat(1024 * 1024)), false);
  assert.deepEqual(closed, ["b"]);
});

test("reusing a socket ID during delivery stops the old batch", () => {
  const { room, b, sent } = setup();
  const replacement = { ...b };
  b.send = (frame) => {
    sent.push(frame);
    room.disconnect("b");
    room.join(replacement);
  };
  room.publish("a", update());
  room.enqueueDurable("b", "first");
  room.enqueueDurable("b", "second");
  room.flush("b");
  assert.deepEqual(sent, ["first"]);
});

test("expiry during durable delivery replaces a stale update with a leave only for witnesses", () => {
  const { room, b, sent, time } = setup();
  room.publish("a", update());
  room.flush("b");
  room.publish("a", update(2));
  time(9999);
  const send = b.send;
  b.send = (frame) => {
    send(frame);
    time(10000);
  };
  room.enqueueDurable("b", "event");
  room.flush("b");
  room.flush("c");
  assert.equal(sent.length, 3);
  assert.equal(sent[1], "b:event");
  assert.match(sent[2]!, /^b:.*presence.leave/);
});

test("a valid update that grows past 4 KiB with the actor ID cannot replace presence", () => {
  const { room, a, sent } = setup();
  const actorUserId = "1234567890123456789";
  room.join({ ...a, id: "d", userId: actorUserId });
  const coordinate = -1.2345678901234567e-100;
  const input = {
    ...JSON.parse(update()),
    cursor: { x: coordinate, y: coordinate },
    selectedElementIds: Array.from(
      { length: 100 },
      (_, i) => board.slice(0, -3) + String(i + 1).padStart(3, "0"),
    ),
  };
  const raw = JSON.stringify(input);
  assert.ok(Buffer.byteLength(raw) <= 4096);
  assert.ok(
    Buffer.byteLength(JSON.stringify({ ...input, type: "presence.state", actorUserId })) > 4096,
  );
  assert.equal(room.publish("d", update()), true);
  assert.equal(room.publish("d", raw), false);
  room.flush("b");
  assert.equal(sent.length, 1);
  assert.match(sent[0]!, /"x":1/);
});

test("backpressure inside the release fence defers the current durable frame", () => {
  let pause = true;
  const { room, sent } = setup(() => {
    if (pause) room.backpressure("b", true);
  });
  room.enqueueDurable("b", "event");
  room.flush("b");
  assert.deepEqual(sent, []);
  pause = false;
  room.backpressure("b", false);
  room.flush("b");
  assert.deepEqual(sent, ["b:event"]);
});

test("drain inside the fence retries the deferred durable head exactly once", () => {
  let pause = true;
  const { room, sent, closed } = setup(
    () => {
      if (pause) room.backpressure("b", true);
    },
    {},
    () => {
      if (!pause) return;
      pause = false;
      room.backpressure("b", false);
      room.flush("b");
    },
  );
  room.enqueueDurable("b", "first");
  room.enqueueDurable("b", "second");
  room.flush("b");
  assert.deepEqual(sent, ["b:first", "b:second"]);
  assert.deepEqual(closed, []);
  assert.equal(room.enqueueDurable("b", "x".repeat(1024 * 1024)), true);
  assert.equal(room.enqueueDurable("b", "x"), false);
  assert.deepEqual(closed, ["b"]);
});

for (const type of ["presence.state", "presence.leave"]) {
  test(`pause and drain inside the recipient fence drops the unsent ${type}`, () => {
    let paused = false;
    const { room, sent, closed } = setup((frame) => {
      if (paused || !frame.includes(type)) return;
      paused = true;
      room.backpressure("b", true);
      room.backpressure("b", false);
      room.flush("b");
    });
    assert.equal(room.publish("a", update()), true);
    if (type === "presence.leave") {
      room.flush("b");
      assert.match(sent.pop()!, /presence.state/);
      room.disconnect("a");
    }
    room.flush("b");
    assert.equal(paused, true);
    assert.deepEqual(sent, []);

    assert.equal(room.publish("c", update(2)), true);
    assert.equal(room.enqueueDurable("b", "edit"), true);
    room.flush("b");
    assert.equal(sent.length, 2);
    assert.equal(sent[0], "b:edit");
    assert.match(sent[1]!, /^b:.*presence.state.*"x":2/);
    assert.deepEqual(closed, []);
  });
}

test("presence expiring inside the recipient fence is never handed off", () => {
  const { room, sent, time } = setup(() => time(10000));
  room.publish("a", update());
  time(9999);
  room.flush("b");
  room.flush("c");
  assert.deepEqual(sent, []);
});

test("a nested flush during the last presence send delivers durable work exactly once", () => {
  const { room, b, sent, closed } = setup();
  b.send = (frame) => {
    sent.push(frame);
    if (frame.includes("presence.state")) {
      room.enqueueDurable(b.id, "event");
      room.flush(b.id);
    }
  };
  room.publish("a", update());
  room.flush(b.id);
  assert.match(sent[0]!, /presence.state/);
  assert.deepEqual(sent.slice(1), ["event"]);
  assert.deepEqual(closed, []);
});

test("a nested flush prioritizes durable work over remaining presence", () => {
  const { room, b, sent } = setup();
  b.send = (frame) => {
    sent.push(frame);
    if (sent.length === 1) {
      room.enqueueDurable(b.id, "event");
      room.flush(b.id);
    }
  };
  assert.equal(room.join({ ...b, id: "d", userId: "3" }), true);
  room.publish("a", update(1));
  room.publish("d", update(2));
  room.flush(b.id);
  assert.equal(sent.length, 3);
  assert.match(sent[0]!, /"x":1/);
  assert.equal(sent[1], "event");
  assert.match(sent[2]!, /"x":2/);
});

test("synchronous flush during send followed by backpressure and drain preserves order and byte count", () => {
  const { room, b, sent, closed } = setup();
  const first = "a".repeat(20);
  const second = "b".repeat(5);
  let nested = false;
  b.send = (frame) => {
    sent.push(frame);
    if (!nested) {
      nested = true;
      room.flush("b");
      room.backpressure("b", true);
    } else if (frame === first) {
      room.backpressure("b", true);
    }
  };
  assert.equal(room.enqueueDurable("b", first), true);
  assert.equal(room.enqueueDurable("b", second), true);
  room.flush("b");
  assert.deepEqual(sent, [first]);
  room.backpressure("b", false);
  room.flush("b");
  assert.deepEqual(sent, [first, second]);
  assert.deepEqual(closed, []);
  assert.equal(room.enqueueDurable("b", "x".repeat(1024 * 1024)), true);
  assert.equal(room.enqueueDurable("b", "x"), false);
  assert.deepEqual(closed, ["b"]);
});

test("flush releases its re-entrancy guard when the clock throws", () => {
  let broken = true;
  const sent: string[] = [];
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
    () => (broken ? -1.5 : 0),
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
    send: (frame) => sent.push(frame),
    close: () => {},
  });
  assert.equal(room.enqueueDurable("a", "event"), true);
  assert.throws(() => room.flush("a"), /Invalid clock/);
  broken = false;
  room.flush("a");
  assert.deepEqual(sent, ["event"]);
});

test("dropped leave does not cause a later unseen visit to emit presence.leave", () => {
  const { room, a, sent, time } = setup();
  assert.equal(room.publish("a", update(1)), true);
  room.flush("b");
  assert.equal(sent.length, 1);
  time(100);
  room.backpressure("b", true);
  room.disconnect("a");
  time(300_000);
  assert.equal(room.join({ ...a, id: "a2" }), true);
  assert.equal(room.publish("a2", update(2)), true);
  time(300_100);
  room.backpressure("b", false);
  room.flush("b");
  time(300_200);
  room.disconnect("a2");
  room.flush("b");
  assert.equal(sent.length, 1);
  time(300_300);
  assert.equal(room.join({ ...a, id: "a3" }), true);
  assert.equal(room.publish("a3", update(3)), true);
  room.flush("b");
  assert.equal(sent.length, 2);
  assert.match(sent[1]!, /"x":3/);
  time(300_400);
  room.disconnect("a3");
  room.flush("b");
  assert.equal(sent.length, 3);
  assert.match(sent[2]!, /presence.leave/);
});

test("stale seen evidence suppresses leave after local presence lifetime even without a dropped leave", () => {
  const first = setup();
  assert.equal(first.room.publish("a", update(1)), true);
  first.room.flush("b");
  assert.equal(first.sent.length, 1);
  first.time(5000);
  first.room.backpressure("b", true);
  assert.equal(first.room.publish("a", update(2)), true);
  first.time(10001);
  first.room.backpressure("b", false);
  first.room.disconnect("a");
  first.room.flush("b");
  assert.equal(first.sent.length, 1);

  const second = setup((frame) => {
    if (frame.includes("presence.leave")) second.time(10001);
  });
  assert.equal(second.room.publish("a", update(1)), true);
  second.room.flush("b");
  assert.equal(second.sent.length, 1);
  second.time(5000);
  second.room.disconnect("a");
  second.time(9999);
  second.room.flush("b");
  assert.equal(second.sent.length, 1);
});

test("disconnect during first handoff sends exactly one leave to the witness", () => {
  const { room, b, sent } = setup();
  const send = b.send;
  b.send = (frame) => {
    send(frame);
    room.disconnect("a");
  };
  room.publish("a", update());
  room.flush("b");
  room.flush("b");
  room.flush("c");
  assert.equal(sent.length, 2);
  assert.match(sent[0]!, /^b:.*presence.state/);
  assert.match(sent[1]!, /^b:.*presence.leave/);
});

test("a replacement published during first handoff supersedes the departing owner", () => {
  const { room, b, sent } = setup();
  const send = b.send;
  b.send = (frame) => {
    send(frame);
    b.send = send;
    room.disconnect("a");
    room.publish("c", update(42));
  };
  room.publish("a", update());
  room.flush("b");
  assert.equal(sent.length, 2);
  assert.match(sent[1]!, /"x":42/);
  room.disconnect("c");
  room.flush("b");
  assert.equal(sent.length, 3);
  assert.match(sent[2]!, /presence.leave/);
});

test("backpressure during first handoff drops the leave and its evidence", () => {
  const { room, b, sent } = setup();
  const send = b.send;
  b.send = (frame) => {
    send(frame);
    room.backpressure("b", true);
    room.disconnect("a");
  };
  room.publish("a", update());
  room.flush("b");
  room.backpressure("b", false);
  room.publish("c", update(2));
  room.disconnect("c");
  room.flush("b");
  assert.equal(sent.length, 1);
});

test("overflow with invalid time closes the owner and clears state before socket ID reuse", () => {
  const { room, a, sent, time } = setup();
  const closes: [number, string][] = [];
  a.close = (code, reason) => closes.push([code, reason]);
  room.publish("a", update());
  room.flush("b");
  time(NaN);
  assert.equal(room.enqueueDurable("a", "x".repeat(1024 * 1024 + 1)), false);
  assert.deepEqual(closes, [[1008, "resync"]]);
  time(1);
  assert.equal(room.join({ ...a, userId: "3" }), true);
  room.flush("c");
  room.flush("b");
  assert.equal(sent.length, 1);
  assert.equal(room.publish("c", update(2)), true);
  room.disconnect("c");
  room.flush("b");
  assert.equal(sent.length, 1);
});

test("a clock failure during disconnect invalidates an in-flight witness", () => {
  const { room, b, sent, time } = setup();
  const send = b.send;
  b.send = (frame) => {
    send(frame);
    time(-1);
    try {
      room.disconnect("a");
    } finally {
      time(1);
    }
  };
  room.publish("a", update());
  room.flush("b");
  room.flush("c");
  room.publish("c", update(2));
  room.disconnect("c");
  room.flush("b");
  assert.equal(sent.length, 1);
});

test("invalid time before leave delivery drops the leave and clears its evidence", () => {
  const { room, b, sent, time } = setup();
  room.publish("a", update());
  room.flush("b");
  room.disconnect("a");
  const send = b.send;
  b.send = (frame) => {
    send(frame);
    if (frame === "event") time(NaN);
  };
  room.enqueueDurable("b", "event");
  room.flush("b");
  time(1);
  room.publish("c", update(2));
  room.disconnect("c");
  room.flush("b");
  assert.equal(sent.length, 2);
  assert.equal(sent[1], "b:event");
});
