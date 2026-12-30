import assert from "node:assert/strict";
import { test } from "node:test";
import { createFixtureDuplexLink } from "../support/fixture-duplex-link.mjs";

test("half-close preserves pending writes while reverse traffic drains", async () => {
  const link = createFixtureDuplexLink({ capacityBytes: 3 });
  const firstRead = link.b.read();
  await link.a.write(Uint8Array.of(1, 2, 3));
  const secondRead = link.b.read();
  const pendingWrite = link.a.write(Uint8Array.of(4, 5));
  link.a.closeWrite();
  const reverseRead = link.a.read();
  await link.b.write(Uint8Array.of(9));

  assert.equal(link.transfer("bToA"), 1);
  assert.deepEqual(await reverseRead, Uint8Array.of(9));
  assert.equal(link.transfer("aToB", 3), 3);
  assert.deepEqual(await firstRead, Uint8Array.of(1, 2, 3));
  await pendingWrite;
  assert.equal(link.transfer("aToB"), 2);
  assert.deepEqual(await secondRead, Uint8Array.of(4, 5));
  assert.equal(link.a.isWriteClosed, true);
  assert.equal(link.b.isReadClosed, false);
});

test("zero-length writes are delivered without consuming capacity", async () => {
  const link = createFixtureDuplexLink({ capacityBytes: 1 });
  const emptyRead = link.b.read();
  await link.a.write(new Uint8Array());
  assert.equal(link.stats.aToB.queuedBytes, 0);
  assert.equal(link.transfer("aToB"), 0);
  assert.deepEqual(await emptyRead, new Uint8Array());
  assert.equal(link.stats.aToB.deliveredBytes, 0);
});

test("capacity is exact and a full queue backpressures until transfer", async () => {
  const link = createFixtureDuplexLink({ capacityBytes: 3 });
  await link.a.write(Uint8Array.of(1, 2, 3));
  let settled = false;
  const pending = link.a.write(Uint8Array.of(4)).then(() => {
    settled = true;
  });
  await Promise.resolve();
  assert.equal(settled, false);
  assert.equal(link.stats.aToB.queuedBytes, 3);
  const read = link.b.read();
  assert.equal(link.transfer("aToB"), 3);
  assert.deepEqual(await read, Uint8Array.of(1, 2, 3));
  await pending;
  assert.equal(link.stats.aToB.queuedBytes, 1);
  const finalRead = link.b.read();
  assert.equal(link.transfer("aToB"), 1);
  assert.deepEqual(await finalRead, Uint8Array.of(4));
  await assert.rejects(link.a.write(Uint8Array.of(1, 2, 3, 4)), RangeError);
});

test("writes snapshot sender buffers at call time", async () => {
  const link = createFixtureDuplexLink({ capacityBytes: 2 });
  const input = Uint8Array.of(7, 8);
  await link.a.write(input);
  input.fill(0);
  const read = link.b.read();
  link.transfer("aToB");
  assert.deepEqual(await read, Uint8Array.of(7, 8));
});

test("simultaneous close settles both directions and pending reads", async () => {
  const link = createFixtureDuplexLink({ capacityBytes: 2 });
  const aRead = link.a.read();
  const bRead = link.b.read();
  link.a.close();
  link.b.close();
  await assert.rejects(aRead, /read side closed/);
  assert.equal(await bRead, null);
  await assert.rejects(link.a.write(Uint8Array.of(1)), /closed/);
  await assert.rejects(link.b.write(Uint8Array.of(1)), /closed/);
  assert.equal(link.a.isReadClosed, true);
  assert.equal(link.a.isWriteClosed, true);
  assert.equal(link.b.isReadClosed, true);
  assert.equal(link.b.isWriteClosed, true);
});

test("read cancellation removes only that waiter", async () => {
  const link = createFixtureDuplexLink({ capacityBytes: 2 });
  const controller = new AbortController();
  const cancelled = link.b.read({ signal: controller.signal });
  const live = link.b.read();
  controller.abort(new Error("cancelled read"));
  await assert.rejects(cancelled, /cancelled read/);
  await link.a.write(Uint8Array.of(3));
  assert.equal(link.transfer("aToB"), 1);
  assert.deepEqual(await live, Uint8Array.of(3));
  assert.equal(link.stats.aToB.deliveredBytes, 1);
});

test("forced disconnect rejects pending reads and discards queued data", async () => {
  const link = createFixtureDuplexLink({ capacityBytes: 3 });
  const pendingRead = link.b.read();
  await link.a.write(Uint8Array.of(1, 2));
  const pendingWrite = link.a.write(Uint8Array.of(3, 4));
  link.disconnect(new Error("forced disconnect"));
  await assert.rejects(pendingRead, /forced disconnect/);
  await assert.rejects(pendingWrite, /forced disconnect/);
  assert.deepEqual(link.stats.aToB, {
    queuedBytes: 0,
    deliveredBytes: 0,
    discardedBytes: 4,
  });
});

test("read closure discards only its incoming direction", async () => {
  const link = createFixtureDuplexLink({ capacityBytes: 3 });
  await link.b.write(Uint8Array.of(1, 2));
  const pendingWrite = link.b.write(Uint8Array.of(3, 4));
  const reverseRead = link.b.read();
  link.a.closeRead();
  await assert.rejects(pendingWrite, /read side closed/);
  assert.equal(link.stats.bToA.queuedBytes, 0);
  assert.equal(link.stats.bToA.discardedBytes, 4);
  await link.a.write(Uint8Array.of(8));
  assert.equal(link.transfer("aToB"), 1);
  assert.deepEqual(await reverseRead, Uint8Array.of(8));
  assert.equal(link.a.isReadClosed, true);
  assert.equal(link.a.isWriteClosed, false);
  await assert.rejects(link.b.write(Uint8Array.of(5)), /read side closed/);
});

test("each new pair has isolated queues and counters", async () => {
  const first = createFixtureDuplexLink({ capacityBytes: 2 });
  const second = createFixtureDuplexLink({ capacityBytes: 2 });
  await first.a.write(Uint8Array.of(1));
  assert.equal(first.stats.aToB.queuedBytes, 1);
  assert.deepEqual(second.stats.aToB, {
    queuedBytes: 0,
    deliveredBytes: 0,
    discardedBytes: 0,
  });
  assert.equal(second.transfer("aToB"), 0);
  assert.equal(second.stats.aToB.deliveredBytes, 0);
});
