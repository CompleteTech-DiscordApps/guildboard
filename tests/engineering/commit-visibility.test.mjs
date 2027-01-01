import { test } from "node:test";
import assert from "node:assert/strict";
import { createCommitVisibilityStore } from "../support/commit-visibility.mjs";

function gate() {
  let enter;
  let open;
  const entered = new Promise((resolve) => {
    enter = resolve;
  });
  const released = new Promise((resolve) => {
    open = resolve;
  });
  return {
    entered,
    release: open,
    async wait() {
      enter();
      await released;
    },
  };
}

const subject = { guildId: "guild-a", boardId: "board-a" };
const collidingBoard = { guildId: "guild-a", boardId: "board-b" };

test("publication exposes a detached whole group at the two explicit barriers", async () => {
  const beforePublish = gate();
  const beforeReply = gate();
  const store = createCommitVisibilityStore({
    beforePublish: ({ scope }) =>
      scope.boardId === subject.boardId ? beforePublish.wait() : undefined,
    beforeReply: ({ scope }) =>
      scope.boardId === subject.boardId ? beforeReply.wait() : undefined,
  });
  const writer = store.writer(subject);
  const reader = store.reader(subject);
  const otherReader = store.reader(collidingBoard);
  const otherWriter = store.writer(collidingBoard);
  otherWriter.stage({ first: { nested: { count: 42 } } });
  await otherWriter.commit();
  const supplied = {
    first: { nested: { count: 1 } },
    second: { nested: ["initial"] },
  };
  writer.stage(supplied);
  const reply = writer.commit();

  await beforePublish.entered;
  supplied.first.nested.count = 999;
  supplied.second.nested.push("mutated");
  assert.deepEqual(reader.readAll(), new Map());
  assert.deepEqual(otherReader.readAll(), new Map([["first", { nested: { count: 42 } }]]));

  beforePublish.release();
  await beforeReply.entered;
  assert.deepEqual(
    reader.readAll(),
    new Map([
      ["first", { nested: { count: 1 } }],
      ["second", { nested: ["initial"] }],
    ]),
  );
  assert.deepEqual(otherReader.readAll(), new Map([["first", { nested: { count: 42 } }]]));

  const observed = reader.readAll();
  observed.get("first").nested.count = 7;
  observed.get("second").nested.push("reader mutation");
  assert.deepEqual(
    reader.readAll(),
    new Map([
      ["first", { nested: { count: 1 } }],
      ["second", { nested: ["initial"] }],
    ]),
  );

  beforeReply.release();
  await reply;
  assert.equal(writer.pendingCount, 0);
});

test("rollback discards staged changes without affecting either scoped reader", async () => {
  const store = createCommitVisibilityStore();
  const writer = store.writer(subject);
  const reader = store.reader(subject);
  const otherReader = store.reader(collidingBoard);
  writer.stage({ same: { nested: [1] } });
  await writer.commit();
  writer.stage({ same: { nested: [2] }, onlyHere: true });
  assert.equal(writer.rollback(), 2);
  assert.deepEqual(reader.readAll(), new Map([["same", { nested: [1] }]]));
  assert.deepEqual(otherReader.readAll(), new Map());
});

test("a lost reply leaves the complete committed group observable", async () => {
  const store = createCommitVisibilityStore({
    beforeReply: async () => {
      throw new Error("reply lost");
    },
  });
  const writer = store.writer(subject);
  const reader = store.reader(subject);
  writer.stage({ first: { value: 1 }, second: { value: 2 } });

  await assert.rejects(writer.commit(), /reply lost/u);
  assert.deepEqual(
    reader.readAll(),
    new Map([
      ["first", { value: 1 }],
      ["second", { value: 2 }],
    ]),
  );
  assert.equal(writer.pendingCount, 0);
});

test("disposing a writer at the pre-publication barrier fences its late callback", async () => {
  const beforePublish = gate();
  const store = createCommitVisibilityStore({
    beforePublish: () => beforePublish.wait(),
  });
  const writer = store.writer(subject);
  const reader = store.reader(subject);
  writer.stage({ first: { nested: true }, second: { nested: true } });
  const reply = writer.commit();

  await beforePublish.entered;
  writer.dispose();
  beforePublish.release();

  await assert.rejects(reply, { code: "WRITER_DISPOSED" });
  assert.deepEqual(reader.readAll(), new Map());
  assert.equal(writer.pendingCount, 0);
  assert.throws(() => writer.stage({ late: true }), { code: "WRITER_DISPOSED" });
  assert.deepEqual(reader.readAll(), new Map());
});
