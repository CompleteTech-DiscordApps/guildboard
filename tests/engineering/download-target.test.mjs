import assert from "node:assert/strict";
import { test } from "node:test";
import { createDownloadTarget } from "../support/download-target.mjs";

test("publishes detached bytes only after every write and close complete", async () => {
  const target = createDownloadTarget({ maxBytes: 8 });
  const attempt = target.beginAttempt({ name: "board.export" });
  const input = Buffer.from([1, 2, 3]);
  const written = attempt.write(input);
  const closed = attempt.close();

  input.fill(9);
  assert.equal(target.completed, undefined);
  assert.equal(attempt.completeNextWrite(), true);
  await written;
  const result = await closed;

  assert.equal(result, target.completed);
  assert.deepEqual([...result.bytes], [1, 2, 3]);
  assert.equal(attempt.released, true);
});

test("repeated close returns its own result after a later attempt completes", async () => {
  const target = createDownloadTarget({ maxBytes: 8 });
  const first = target.beginAttempt({ name: "first.export" });
  const firstWrite = first.write(Buffer.from([1]));
  const firstClose = first.close();
  assert.equal(first.completeNextWrite(), true);
  await firstWrite;
  const firstResult = await firstClose;

  const second = target.beginAttempt({ name: "second.export" });
  const secondWrite = second.write(Buffer.from([2]));
  const secondClose = second.close();
  assert.equal(second.completeNextWrite(), true);
  await secondWrite;
  const secondResult = await secondClose;

  const repeatedFirstResult = await first.close();
  assert.equal(repeatedFirstResult.name, "first.export");
  assert.equal(repeatedFirstResult.attemptId, first.attemptId);
  assert.deepEqual([...repeatedFirstResult.bytes], [1]);
  assert.equal(repeatedFirstResult, firstResult);
  assert.notEqual(repeatedFirstResult, secondResult);
  assert.equal(secondResult.name, "second.export");
  assert.equal(secondResult.attemptId, second.attemptId);
  assert.deepEqual([...secondResult.bytes], [2]);
});

test("cancellation during a write never publishes partial bytes and releases the handle", async () => {
  const target = createDownloadTarget({ maxBytes: 8 });
  const attempt = target.beginAttempt({ name: "cancelled.export" });
  const pendingWrite = attempt.write(Buffer.from([4, 5]));
  const expectedRejection = assert.rejects(pendingWrite, /cancelled/u);
  const closed = attempt.close();
  const expectedCloseRejection = assert.rejects(closed, /cancelled/u);

  assert.equal(attempt.abort("cancelled"), true);
  await Promise.all([expectedRejection, expectedCloseRejection]);
  assert.equal(target.completed, undefined);
  assert.equal(attempt.completeNextWrite(), false);
  assert.equal(attempt.released, true);
});

test("a failed final close does not expose the written bytes as a completed export", async () => {
  const target = createDownloadTarget({ maxBytes: 8 });
  const attempt = target.beginAttempt({ name: "close-fails.export", failClose: true });
  const pendingWrite = attempt.write(Buffer.from([6, 7]));
  const closed = assert.rejects(attempt.close(), /close failure/u);

  assert.equal(attempt.completeNextWrite(), true);
  await pendingWrite;
  await closed;
  assert.equal(target.completed, undefined);
  assert.equal(attempt.released, true);
});

test("a late write completion from a replaced attempt cannot affect its replacement", async () => {
  const target = createDownloadTarget({ maxBytes: 8 });
  const oldAttempt = target.beginAttempt({ name: "same-name.export" });
  const oldWrite = oldAttempt.write(Buffer.from([1, 1]));
  const oldWriteRejection = assert.rejects(oldWrite, /replaced/u);

  const newAttempt = target.beginAttempt({ name: "same-name.export" });
  assert.equal(oldAttempt.released, true);
  assert.equal(oldAttempt.completeNextWrite(), false);
  await oldWriteRejection;

  const newWrite = newAttempt.write(Buffer.from([2, 2]));
  const newClose = newAttempt.close();
  assert.equal(newAttempt.completeNextWrite(), true);
  await newWrite;
  const result = await newClose;

  assert.deepEqual([...result.bytes], [2, 2]);
  assert.equal(result.attemptId, newAttempt.attemptId);
  assert.equal(oldAttempt.released, true);
  assert.equal(newAttempt.released, true);
});

test("identically named destinations remain independent and allow empty exports", async () => {
  const firstTarget = createDownloadTarget({ maxBytes: 4 });
  const secondTarget = createDownloadTarget({ maxBytes: 4 });
  const first = firstTarget.beginAttempt({ name: "download.export" });
  const second = secondTarget.beginAttempt({ name: "download.export" });
  const firstWrite = first.write(Buffer.from([3]));
  const secondWrite = second.write(Buffer.alloc(0));
  const firstClose = first.close();
  const secondClose = second.close();

  assert.equal(first.completeNextWrite(), true);
  assert.equal(second.completeNextWrite(), true);
  await Promise.all([firstWrite, secondWrite]);
  const [firstResult, secondResult] = await Promise.all([firstClose, secondClose]);

  assert.equal(firstResult.name, secondResult.name);
  assert.deepEqual([...firstResult.bytes], [3]);
  assert.deepEqual([...secondResult.bytes], []);
  assert.notEqual(firstResult, secondResult);
  assert.equal(firstTarget.completed, firstResult);
  assert.equal(secondTarget.completed, secondResult);
});

test("enforces the byte ceiling across pending writes without changing accepted writes", async () => {
  const target = createDownloadTarget({ maxBytes: 3 });
  const attempt = target.beginAttempt({ name: "bounded.export" });
  const accepted = attempt.write(Buffer.from([1, 2]));

  await assert.rejects(attempt.write(Buffer.from([3, 4])), /maxBytes/u);
  const closed = attempt.close();
  assert.equal(attempt.completeNextWrite(), true);
  await accepted;
  const result = await closed;

  assert.deepEqual([...result.bytes], [1, 2]);
  assert.equal(attempt.released, true);
});

test("rejects invalid limits and non-byte writes", async () => {
  assert.throws(() => createDownloadTarget({ maxBytes: -1 }), /maxBytes/u);
  assert.throws(() => createDownloadTarget({ maxBytes: 1.5 }), /maxBytes/u);

  const attempt = createDownloadTarget({ maxBytes: 1 }).beginAttempt({ name: "invalid.export" });
  await assert.rejects(attempt.write("not bytes"), /Uint8Array/u);
  attempt.abort();
});
