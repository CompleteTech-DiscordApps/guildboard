import assert from "node:assert/strict";
import test from "node:test";
import { createSocketBuffer } from "../support/socket-buffer.mjs";

test("copies offset byte views, bounds admission, and drains across write boundaries", () => {
  const completed = [];
  const sender = createSocketBuffer({ maxPendingBytes: 5 });
  const source = Uint8Array.of(90, 1, 2, 3, 91);
  const first = sender.enqueue(source.subarray(1, 4), (result) => completed.push(result));
  const second = sender.enqueue(Uint8Array.of(4, 5), (result) => completed.push(result));

  assert.deepEqual(first, { accepted: true, id: 1 });
  assert.deepEqual(second, { accepted: true, id: 2 });
  assert.deepEqual(sender.enqueue(Uint8Array.of(6)), { accepted: false, reason: "capacity" });
  assert.equal(sender.pendingBytes, 5);
  assert.equal(sender.pendingWriteCount, 2);

  source.fill(0);
  assert.deepEqual(sender.drain(4), { drainedBytes: 4, pendingBytes: 1 });
  assert.equal(sender.pendingWriteCount, 1);
  assert.deepEqual(completed, [
    { type: "completion", id: 1, outcome: "delivered", bytesWritten: 3, byteLength: 3 },
  ]);
  assert.deepEqual(sender.drain(1), { drainedBytes: 1, pendingBytes: 0 });
  assert.deepEqual(
    completed.map(({ id, outcome, bytesWritten, byteLength }) => ({
      id,
      outcome,
      bytesWritten,
      byteLength,
    })),
    [
      { id: 1, outcome: "delivered", bytesWritten: 3, byteLength: 3 },
      { id: 2, outcome: "delivered", bytesWritten: 2, byteLength: 2 },
    ],
  );
  assert.deepEqual(
    sender.events.map(({ type, id, reason, bytesWritten, pendingBytes }) => ({
      type,
      id,
      reason,
      bytesWritten,
      pendingBytes,
    })),
    [
      { type: "enqueue", id: 1, reason: undefined, bytesWritten: undefined, pendingBytes: 3 },
      { type: "enqueue", id: 2, reason: undefined, bytesWritten: undefined, pendingBytes: 5 },
      { type: "refused", id: undefined, reason: "capacity", bytesWritten: undefined, pendingBytes: undefined },
      { type: "completion", id: 1, reason: undefined, bytesWritten: 3, pendingBytes: undefined },
      { type: "partial", id: 2, reason: undefined, bytesWritten: 1, pendingBytes: 1 },
      { type: "completion", id: 2, reason: undefined, bytesWritten: 2, pendingBytes: undefined },
    ],
  );
});

test("zero progress and invalid drains do not change admitted work", () => {
  const sender = createSocketBuffer({ maxPendingBytes: 5 });
  const completed = [];
  sender.enqueue(Uint8Array.of(1, 2), (result) => completed.push(result));
  sender.enqueue(Uint8Array.of(3, 4, 5), (result) => completed.push(result));
  const eventsBefore = sender.events;

  assert.deepEqual(sender.drain(0), { drainedBytes: 0, pendingBytes: 5 });
  assert.throws(() => sender.drain(6), RangeError);
  assert.equal(sender.pendingBytes, 5);
  assert.equal(sender.pendingWriteCount, 2);
  assert.deepEqual(completed, []);
  assert.deepEqual(sender.events, eventsBefore);

  assert.deepEqual(sender.drain(5), { drainedBytes: 5, pendingBytes: 0 });
  assert.equal(completed.length, 2);
});

test("close records partial progress then fails queued writes in FIFO order", () => {
  const sender = createSocketBuffer({ maxPendingBytes: 8 });
  const completed = [];
  sender.enqueue(Uint8Array.of(1, 2, 3), (result) => completed.push(result));
  sender.enqueue(Uint8Array.of(4, 5, 6, 7), (result) => completed.push(result));
  sender.enqueue(Uint8Array.of(8), (result) => completed.push(result));

  assert.deepEqual(sender.drain(4), { drainedBytes: 4, pendingBytes: 4 });
  assert.equal(sender.close(), true);
  assert.equal(sender.close(), false);
  assert.deepEqual(sender.enqueue(Uint8Array.of(9)), { accepted: false, reason: "closed" });
  assert.equal(sender.pendingBytes, 0);
  assert.equal(sender.pendingWriteCount, 0);
  assert.deepEqual(
    completed.map(({ id, outcome, bytesWritten, byteLength }) => ({
      id,
      outcome,
      bytesWritten,
      byteLength,
    })),
    [
      { id: 1, outcome: "delivered", bytesWritten: 3, byteLength: 3 },
      { id: 2, outcome: "closed", bytesWritten: 1, byteLength: 4 },
      { id: 3, outcome: "closed", bytesWritten: 0, byteLength: 1 },
    ],
  );
  assert.deepEqual(sender.events.map(({ type, id, reason }) => ({ type, id, reason })), [
    { type: "enqueue", id: 1, reason: undefined },
    { type: "enqueue", id: 2, reason: undefined },
    { type: "enqueue", id: 3, reason: undefined },
    { type: "completion", id: 1, reason: undefined },
    { type: "partial", id: 2, reason: undefined },
    { type: "close", id: undefined, reason: undefined },
    { type: "completion", id: 2, reason: undefined },
    { type: "completion", id: 3, reason: undefined },
  ]);
});

test("injected transport failure is terminal and keeps its original error", () => {
  const sender = createSocketBuffer({ maxPendingBytes: 4 });
  const completed = [];
  const error = new Error("injected transport failure");
  sender.enqueue(Uint8Array.of(1, 2), (result) => completed.push(result));
  sender.enqueue(Uint8Array.of(3, 4), (result) => completed.push(result));

  assert.equal(sender.fail(error), true);
  assert.equal(sender.fail(new Error("later failure")), false);
  assert.equal(sender.pendingBytes, 0);
  assert.deepEqual(sender.enqueue(Uint8Array.of(5)), {
    accepted: false,
    reason: "transport-failure",
  });
  assert.equal(sender.events[2].type, "failure");
  assert.equal(sender.events[2].error, error);
  assert.deepEqual(
    completed.map(({ id, outcome, error: completionError }) => ({ id, outcome, error: completionError })),
    [
      { id: 1, outcome: "transport-failure", error },
      { id: 2, outcome: "transport-failure", error },
    ],
  );
});

test("completion callbacks can enqueue reentrantly without disturbing FIFO order", () => {
  const sender = createSocketBuffer({ maxPendingBytes: 4 });
  const completed = [];
  let reentrantAdmission;
  sender.enqueue(Uint8Array.of(1), () => {
    completed.push(1);
    reentrantAdmission = sender.enqueue(Uint8Array.of(3), () => completed.push(3));
  });
  sender.enqueue(Uint8Array.of(2), () => completed.push(2));

  assert.deepEqual(sender.drain(2), { drainedBytes: 2, pendingBytes: 1 });
  assert.deepEqual(reentrantAdmission, { accepted: true, id: 3 });
  assert.deepEqual(completed, [1, 2]);
  assert.deepEqual(sender.drain(1), { drainedBytes: 1, pendingBytes: 0 });
  assert.deepEqual(completed, [1, 2, 3]);
  assert.deepEqual(
    sender.events.filter(({ type }) => type === "completion").map(({ id }) => id),
    [1, 2, 3],
  );
});

test("two senders keep pending bytes, histories, and failures isolated", () => {
  const first = createSocketBuffer({ maxPendingBytes: 2 });
  const second = createSocketBuffer({ maxPendingBytes: 3 });
  first.enqueue(Uint8Array.of(1, 2));
  second.enqueue(Uint8Array.of(3, 4, 5));

  assert.equal(first.pendingBytes, 2);
  assert.equal(second.pendingBytes, 3);
  first.fail(new Error("first sender failed"));
  assert.equal(first.pendingBytes, 0);
  assert.equal(second.pendingBytes, 3);
  assert.deepEqual(second.events.map(({ type }) => type), ["enqueue"]);
  assert.deepEqual(second.drain(3), { drainedBytes: 3, pendingBytes: 0 });
  assert.deepEqual(first.events.map(({ type }) => type), ["enqueue", "failure", "completion"]);
});

test("invalid bounds, views, callbacks, and failure values are rejected", () => {
  for (const maxPendingBytes of [undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => createSocketBuffer({ maxPendingBytes }), TypeError);
  }
  const sender = createSocketBuffer({ maxPendingBytes: 2 });
  assert.throws(() => sender.enqueue(new ArrayBuffer(1)), TypeError);
  assert.throws(() => sender.enqueue(new Uint8Array(0)), RangeError);
  assert.throws(() => sender.enqueue(Uint8Array.of(1), 3), TypeError);
  assert.throws(() => sender.drain(-1), TypeError);
  assert.throws(() => sender.drain(1.5), TypeError);
  assert.throws(() => sender.fail("offline"), TypeError);
  assert.equal(sender.pendingBytes, 0);
  assert.deepEqual(sender.events, []);
});
