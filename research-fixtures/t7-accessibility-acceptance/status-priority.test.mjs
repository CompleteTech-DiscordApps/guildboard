import assert from "node:assert/strict";
import { test } from "node:test";
import { createStatusPriority } from "./status-priority.mjs";

function controlled() {
  const jobs = new Map();
  let next = 0;
  const broker = createStatusPriority({
    schedule(callback) {
      const id = ++next;
      jobs.set(id, callback);
      return id;
    },
    cancel(id) { jobs.delete(id); },
    limit: 8,
  });
  return {
    broker,
    run() {
      const pending = [...jobs.entries()];
      jobs.clear();
      for (const [, callback] of pending) callback();
    },
    get scheduled() { return jobs.size; },
  };
}

test("same-turn updates coalesce background presence and keep terminal save state", () => {
  const clock = controlled();
  const { broker } = clock;
  broker.switchBoard("board-a");
  broker.post({ boardId: "board-a", kind: "save", state: "pending" });
  broker.post({ boardId: "board-a", kind: "presence", state: "changed", count: 2 });
  broker.post({ boardId: "board-a", kind: "presence", state: "changed", count: 3 });
  broker.post({ boardId: "board-a", kind: "save", state: "saved" });

  assert.equal(clock.scheduled, 1, "one controlled flush is scheduled for the turn");
  assert.deepEqual(broker.snapshot().emitted, []);
  clock.run();

  const result = broker.snapshot();
  assert.equal(result.emitted.at(-1).channel, "status");
  assert.match(result.emitted.at(-1).text, /saved/i);
  assert.ok(result.emitted.some((item) => /3/.test(item.text)), "latest presence count is retained");
  assert.ok(result.superseded.length >= 2, "pending save and stale count are recorded as superseded");
});

test("identical background notices do not produce duplicate announcements", () => {
  const clock = controlled();
  clock.broker.switchBoard("board-a");
  for (let i = 0; i < 5; i += 1) {
    clock.broker.post({ boardId: "board-a", kind: "presence", state: "changed", count: 4 });
  }
  clock.run();
  const { emitted, superseded } = clock.broker.snapshot();
  assert.equal(emitted.length, 1);
  assert.ok(superseded.length >= 4);
});

test("urgent access loss wins over polite updates and recovery can be announced later", () => {
  const clock = controlled();
  clock.broker.switchBoard("board-a");
  clock.broker.post({ boardId: "board-a", kind: "save", state: "saved" });
  clock.broker.post({ boardId: "board-a", kind: "permission", state: "lost" });
  clock.run();
  let result = clock.broker.snapshot();
  assert.equal(result.emitted.at(-1).channel, "alert");
  assert.match(result.emitted.at(-1).text, /access|permission/i);
  assert.ok(result.superseded.length >= 1, "the polite success is reported as superseded");

  clock.broker.post({ boardId: "board-a", kind: "permission", state: "restored" });
  clock.run();
  result = clock.broker.snapshot();
  assert.match(result.emitted.at(-1).text, /restor|available/i);
});

test("unresolved save is not displaced by a later stale success", () => {
  const clock = controlled();
  clock.broker.switchBoard("board-a");
  clock.broker.post({ boardId: "board-a", kind: "save", state: "unknown" });
  clock.run();
  clock.broker.post({ boardId: "board-a", kind: "save", state: "saved" });
  clock.run();
  let result = clock.broker.snapshot();
  assert.equal(result.emitted.length, 1, "stale success is not emitted after the unresolved alert");
  assert.equal(result.emitted.at(-1).channel, "alert");
  assert.match(result.emitted.at(-1).text, /unknown|confirm|pending|reconcil/i);
  assert.ok(result.superseded.some((item) => item.state === "saved"));

  clock.broker.post({ boardId: "board-a", kind: "save", state: "saved", confirmed: true });
  clock.run();
  result = clock.broker.snapshot();
  assert.equal(result.emitted.at(-1).channel, "status", "a confirmed receipt can settle the alert");
  assert.match(result.emitted.at(-1).text, /saved/i);
});

test("access loss blocks stale save success until access is restored", () => {
  const clock = controlled();
  clock.broker.switchBoard("board-a");
  clock.broker.post({ boardId: "board-a", kind: "permission", state: "lost" });
  clock.run();
  clock.broker.post({ boardId: "board-a", kind: "save", state: "saved", confirmed: true });
  assert.equal(clock.scheduled, 0);
  clock.broker.post({ boardId: "board-a", kind: "permission", state: "restored" });
  clock.broker.post({ boardId: "board-a", kind: "save", state: "saved", confirmed: true });
  clock.run();
  const result = clock.broker.snapshot();
  assert.match(result.emitted.at(-1).text, /saved/i);
  assert.ok(result.superseded.some((item) => item.kind === "save" && item.state === "saved"));
});

test("switching boards drops queued messages from the old board", () => {
  const clock = controlled();
  clock.broker.switchBoard("board-a");
  clock.broker.post({ boardId: "board-a", kind: "save", state: "saved" });
  clock.broker.switchBoard("board-b");
  clock.broker.post({ boardId: "board-b", kind: "connection", state: "connected" });
  clock.run();
  const result = clock.broker.snapshot();
  assert.equal(result.boardId, "board-b");
  assert.ok(result.emitted.every((item) => item.boardId === "board-b"));
  assert.ok(result.superseded.some((item) => item.boardId === "board-a"));
});

test("disposal cancels a pending flush and does not emit queued messages", () => {
  const clock = controlled();
  clock.broker.switchBoard("board-a");
  clock.broker.post({ boardId: "board-a", kind: "connection", state: "reconnecting" });
  assert.equal(clock.scheduled, 1);
  clock.broker.dispose();
  assert.equal(clock.scheduled, 0);
  clock.run();
  const result = clock.broker.snapshot();
  assert.equal(result.disposed, true);
  assert.deepEqual(result.emitted, []);
});

test("bounded inputs, hidden content, and focus are untouched", () => {
  const clock = controlled();
  const focus = { target: "save-button" };
  clock.broker.switchBoard("board-a");
  for (let i = 0; i < 20; i += 1) {
    clock.broker.post({
      boardId: "board-a",
      kind: "presence",
      state: "changed",
      count: i,
      hiddenText: "SECRET_BOARD_CONTENT",
    });
  }
  assert.ok(clock.broker.snapshot().pending.length <= 8, "queue stays within its configured bound");
  clock.run();
  const snapshot = clock.broker.snapshot();
  assert.ok(snapshot.pending.length <= 8, "pending message count respects the configured bound");
  assert.equal(focus.target, "save-button", "the pure broker does not move UI focus");
  assert.equal(JSON.stringify(snapshot).includes("SECRET_BOARD_CONTENT"), false);
});

test("the queue refuses an over-limit urgent message and records it", () => {
  const broker = createStatusPriority({ schedule: () => 1, limit: 1 });
  broker.switchBoard("board-a");
  assert.equal(broker.post({ boardId: "board-a", kind: "save", state: "unknown" }), true);
  assert.equal(broker.post({ boardId: "board-a", kind: "connection", state: "unavailable" }), false);
  assert.equal(broker.snapshot().pending.length, 1);
  assert.equal(broker.snapshot().superseded.length, 1);
});

test("a scheduler that flushes immediately leaves no stuck timer", () => {
  const broker = createStatusPriority({ schedule(callback) { callback(); return 1; } });
  broker.switchBoard("board-a");
  broker.post({ boardId: "board-a", kind: "connection", state: "reconnecting" });
  broker.post({ boardId: "board-a", kind: "connection", state: "connected" });
  assert.deepEqual(broker.snapshot().emitted.map((item) => item.state), ["reconnecting", "connected"]);
});
