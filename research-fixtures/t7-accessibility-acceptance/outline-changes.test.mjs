import assert from "node:assert/strict";
import { test } from "node:test";

import { createOutlineChangeAnnouncer } from "./outline-changes.mjs";

class TestClock {
  #now = 0;
  #nextId = 1;
  #timers = new Map();

  schedule = (callback, delay) => {
    const id = this.#nextId++;
    this.#timers.set(id, { at: this.#now + delay, callback });
    return id;
  };

  cancel = (id) => this.#timers.delete(id);

  tick(duration) {
    const target = this.#now + duration;
    for (;;) {
      const next = [...this.#timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      const [id, timer] = next;
      this.#timers.delete(id);
      this.#now = timer.at;
      timer.callback();
    }
    this.#now = target;
  }

  get pending() { return this.#timers.size; }
}

function setup(intervalMs = 50) {
  const clock = new TestClock();
  const messages = [];
  const announcer = createOutlineChangeAnnouncer({
    announce: (message) => messages.push(message),
    schedule: clock.schedule,
    cancel: clock.cancel,
    intervalMs,
  });
  return { announcer, clock, messages };
}

function snapshot(boardId, revision, objects, readAccess = true) {
  return { boardId, revision: String(revision), objects, readAccess };
}

test("initial hydration is silent and successive repeated revisions coalesce once", () => {
  const { announcer, clock, messages } = setup();
  announcer.observe(snapshot("board-a", 1, [{ id: "one", revision: "1" }, { id: "two", revision: "1" }]));
  assert.deepEqual(messages, []);

  announcer.observe(snapshot("board-a", 2, [{ id: "one", revision: "2" }, { id: "two", revision: "1" }]));
  announcer.observe(snapshot("board-a", 3, [{ id: "one", revision: "3" }, { id: "two", revision: "1" }]));
  announcer.observe(snapshot("board-a", 4, [
    { id: "one", revision: "3" }, { id: "two", revision: "2" }, { id: "three", revision: "1" },
  ]));
  assert.equal(clock.pending, 1);
  clock.tick(50);
  assert.deepEqual(messages, ["Board changes: 1 object added, 2 objects updated."]);
  assert.equal(clock.pending, 0);
});

test("an object added then removed inside the interval cancels from the net summary", () => {
  const { announcer, clock, messages } = setup();
  announcer.observe(snapshot("board-a", 1, [{ id: "base", revision: "1" }]));
  announcer.observe(snapshot("board-a", 2, [{ id: "base", revision: "1" }, { id: "temporary", revision: "1" }]));
  announcer.observe(snapshot("board-a", 3, [{ id: "base", revision: "1" }]));
  assert.equal(clock.pending, 0);
  clock.tick(100);
  assert.deepEqual(messages, []);
});

test("focused-object edits are summarized without speaking text, participant names, or IDs", () => {
  const { announcer, clock, messages } = setup();
  announcer.observe(snapshot("board-a", 10, [{ id: "secret-object-id", revision: "1" }]));
  announcer.observe(snapshot("board-a", 11, [{ id: "secret-object-id", revision: "2" }]));
  clock.tick(50);
  assert.deepEqual(messages, ["Board changes: 1 object updated."]);
  assert.equal(messages.join(" ").includes("secret-object-id"), false);
});

test("simultaneous board announcers keep independent timers and summaries", () => {
  const clock = new TestClock();
  const first = [];
  const second = [];
  const boardA = createOutlineChangeAnnouncer({ announce: (message) => first.push(message), schedule: clock.schedule, cancel: clock.cancel, intervalMs: 25 });
  const boardB = createOutlineChangeAnnouncer({ announce: (message) => second.push(message), schedule: clock.schedule, cancel: clock.cancel, intervalMs: 50 });
  boardA.observe(snapshot("board-a", 1, []));
  boardB.observe(snapshot("board-b", 1, []));
  boardA.observe(snapshot("board-a", 2, [{ id: "a-id", revision: "1" }]));
  boardB.observe(snapshot("board-b", 2, [{ id: "b-id", revision: "1" }]));
  clock.tick(25);
  assert.deepEqual(first, ["Board changes: 1 object added."]);
  assert.deepEqual(second, []);
  clock.tick(25);
  assert.deepEqual(second, ["Board changes: 1 object added."]);
  boardA.dispose();
  boardB.dispose();
});

test("board switch cancels pending work and silently hydrates the new board", () => {
  const { announcer, clock, messages } = setup();
  announcer.observe(snapshot("board-a", 1, []));
  announcer.observe(snapshot("board-a", 2, [{ id: "private-id", revision: "1" }]));
  announcer.observe(snapshot("board-b", 9, [{ id: "other-id", revision: "1" }]));
  clock.tick(100);
  assert.deepEqual(messages, []);
  assert.equal(clock.pending, 0);
});

test("lost read access cancels pending messages and requires silent rehydration", () => {
  const { announcer, clock, messages } = setup();
  announcer.observe(snapshot("board-a", 1, []));
  announcer.observe(snapshot("board-a", 2, [{ id: "object-id", revision: "1" }]));
  announcer.observe(snapshot("board-a", 3, [], false));
  clock.tick(100);
  assert.deepEqual(messages, []);
  assert.equal(clock.pending, 0);
  announcer.observe(snapshot("board-a", 4, [{ id: "object-id", revision: "1" }]));
  clock.tick(100);
  assert.deepEqual(messages, []);
});

test("disposal clears the timer, is idempotent, and ignores later snapshots", () => {
  const { announcer, clock, messages } = setup();
  announcer.observe(snapshot("board-a", 1, []));
  announcer.observe(snapshot("board-a", 2, [{ id: "object-id", revision: "1" }]));
  announcer.dispose();
  announcer.dispose();
  assert.equal(clock.pending, 0);
  assert.equal(announcer.observe(snapshot("board-a", 3, [])), false);
  clock.tick(100);
  assert.deepEqual(messages, []);
});

test("stale snapshots and malformed or duplicate objects cannot create announcements", () => {
  const { announcer, clock, messages } = setup();
  announcer.observe(snapshot("board-a", 2, [{ id: "object-id", revision: "1" }]));
  assert.equal(announcer.observe(snapshot("board-a", 1, [{ id: "object-id", revision: "2" }])), false);
  assert.throws(() => announcer.observe(snapshot("board-a", 3, [
    { id: "same", revision: "1" }, { id: "same", revision: "2" },
  ])), /unique/);
  clock.tick(100);
  assert.deepEqual(messages, []);
});
