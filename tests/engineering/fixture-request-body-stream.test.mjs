import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { test } from "node:test";
import { createFixtureRequestBodyStream } from "../support/fixture-request-body-stream.mjs";

const done = { done: true, value: undefined };

test("a size check stops on the first excess byte without pulling the queued tail", async () => {
  const source = createFixtureRequestBodyStream();
  source.enqueue(Uint8Array.of(1, 2, 3));
  source.enqueue(Uint8Array.of(4));
  source.enqueue(Uint8Array.of(5, 6));
  source.end();
  const before = source.observe();
  assert.equal(before.reads, 0);
  assert.equal(before.queuedBytes, 6);
  assert.ok(Object.isFrozen(before));

  let size = 0;
  for await (const chunk of source.body) {
    size += chunk.byteLength;
    if (size > 3) {
      assert.equal(source.observe().queuedBytes, 2);
      break;
    }
  }

  assert.equal(size, 4);
  assert.deepEqual(source.observe(), {
    reads: 2,
    chunks: 2,
    bytes: 4,
    queuedBytes: 0,
    pending: 0,
    cleanups: 1,
    terminal: "return",
  });
  assert.equal(before.queuedBytes, 6);
});

test("each pull waits for its own chunk or an explicit end", async () => {
  const source = createFixtureRequestBodyStream();
  const iterator = source.body[Symbol.asyncIterator]();
  const first = iterator.next();
  assert.deepEqual(source.observe(), {
    reads: 1,
    chunks: 0,
    bytes: 0,
    queuedBytes: 0,
    pending: 1,
    cleanups: 0,
    terminal: undefined,
  });
  assert.equal(source.enqueue(Uint8Array.of(1)), true);
  assert.deepEqual(await first, { done: false, value: Uint8Array.of(1) });
  assert.equal(source.observe().pending, 0);

  const second = iterator.next();
  assert.equal(source.observe().pending, 1);
  assert.equal(source.observe().bytes, 1);
  source.enqueue(Uint8Array.of(2, 3));
  assert.deepEqual(await second, { done: false, value: Uint8Array.of(2, 3) });

  const last = iterator.next();
  assert.equal(source.end(), true);
  assert.deepEqual(await last, done);
  assert.equal(source.cancel(), false);
  assert.equal(source.fail(), false);
  assert.deepEqual(await iterator.return(), done);
  assert.deepEqual(await iterator.next(), done);
  assert.deepEqual(source.observe(), {
    reads: 3,
    chunks: 2,
    bytes: 3,
    queuedBytes: 0,
    pending: 0,
    cleanups: 1,
    terminal: "end",
  });
});

test("queued and waiting reads get independent copies of just the supplied byte slice", async () => {
  const source = createFixtureRequestBodyStream();
  const backing = Buffer.from([90, 1, 2, 91]);
  const slice = backing.subarray(1, 3);
  const first = source.body.next();
  source.enqueue(slice);
  slice.fill(3);
  source.enqueue(slice);
  slice.fill(4);
  source.enqueue(slice.subarray(1));
  backing.fill(0);
  assert.equal(source.observe().queuedBytes, 3);
  assert.equal(source.end(), true);
  assert.equal(source.enqueue(slice), false);
  assert.equal(source.end(), false);

  const { value } = await first;
  assert.deepEqual(value, Uint8Array.of(1, 2));
  assert.equal(value.buffer.byteLength, 2);
  value.fill(9);
  const rest = [];
  for await (const chunk of source.body) rest.push([...chunk]);
  assert.deepEqual(rest, [[3, 3], [4]]);
  assert.equal(source.observe().bytes, 5);
  assert.equal(source.observe().terminal, "end");
  assert.equal(source.observe().queuedBytes, 0);
});

test("failure rejects the waiting read once and preserves earlier delivery counts", async () => {
  const source = createFixtureRequestBodyStream();
  source.enqueue(Uint8Array.of(8));
  await source.body.next();
  const failure = assert.rejects(source.body.next(), { message: "Scripted request body failure" });
  assert.equal(source.fail(), true);
  await failure;
  assert.equal(source.fail(), false);
  assert.equal(source.cancel(), false);
  assert.equal(source.end(), false);
  assert.equal(source.enqueue(Uint8Array.of(9)), false);
  assert.deepEqual(await source.body.return(), done);
  assert.deepEqual(await source.body.next(), done);
  assert.deepEqual(source.observe(), {
    reads: 2,
    chunks: 1,
    bytes: 1,
    queuedBytes: 0,
    pending: 0,
    cleanups: 1,
    terminal: "failure",
  });
});

test("failure before a read drops buffered bytes and is reported to the next reader", async () => {
  const source = createFixtureRequestBodyStream();
  source.enqueue(Uint8Array.of(1, 2));
  source.fail();
  assert.equal(source.observe().queuedBytes, 0);
  await assert.rejects(source.body.next(), /Scripted request body failure/);
  assert.deepEqual(await source.body.next(), done);
  assert.equal(source.observe().bytes, 0);
});

test("an overlapping pull cannot displace the waiting reader or consume its chunk", async () => {
  const source = createFixtureRequestBodyStream();
  const first = source.body.next();
  const before = source.observe();
  await assert.rejects(source.body[Symbol.asyncIterator]().next(), /already pending/);
  assert.deepEqual(source.observe(), before);
  source.enqueue(Uint8Array.of(7));
  assert.deepEqual(await first, { done: false, value: Uint8Array.of(7) });
  source.end();
  assert.deepEqual(await source.body.next(), done);
});

test("cancellation before the first chunk interrupts both idle and waiting bodies", async () => {
  for (const waiting of [false, true]) {
    const source = createFixtureRequestBodyStream();
    const read = waiting ? source.body.next() : undefined;
    assert.equal(source.cancel(), true);
    assert.equal(source.cancel(), false);
    assert.equal(source.enqueue(Uint8Array.of(1)), false);
    await assert.rejects(read ?? source.body.next(), { name: "AbortError" });
    assert.deepEqual(await source.body.next(), done);
    assert.deepEqual(source.observe(), {
      reads: 1,
      chunks: 0,
      bytes: 0,
      queuedBytes: 0,
      pending: 0,
      cleanups: 1,
      terminal: "cancel",
    });
  }
});

test("iterator return releases a pending read and repeated cleanup is inert", async () => {
  const source = createFixtureRequestBodyStream();
  const read = source.body.next();
  assert.deepEqual(await source.body.return(), done);
  assert.deepEqual(await read, done);
  const after = source.observe();
  assert.equal(after.terminal, "return");
  assert.equal(after.cleanups, 1);
  assert.equal(after.pending, 0);
  assert.deepEqual(await source.body.return(), done);
  assert.equal(source.cancel(), false);
  assert.equal(source.fail(), false);
  assert.equal(source.end(), false);
  assert.deepEqual(await source.body.next(), done);
  assert.deepEqual(source.observe(), after);
});

test("cancellation interrupts a graceful drain without changing the first delivery", async () => {
  const source = createFixtureRequestBodyStream();
  source.enqueue(Uint8Array.of(1));
  source.enqueue(Uint8Array.of(2, 3));
  source.end();
  const first = source.body.next();
  assert.equal(source.fail(), false);
  assert.equal(source.observe().queuedBytes, 2);
  assert.equal(source.cancel(), true);
  assert.deepEqual(await first, { done: false, value: Uint8Array.of(1) });
  await assert.rejects(source.body.next(), { name: "AbortError" });
  assert.equal(source.observe().queuedBytes, 0);
  assert.equal(source.observe().bytes, 1);
  assert.equal(source.observe().cleanups, 1);
  assert.equal(source.observe().terminal, "cancel");
});

test("cancelling one concurrent body leaves the other reader and queue independent", async () => {
  const left = createFixtureRequestBodyStream();
  const right = createFixtureRequestBodyStream();
  const reads = Promise.all([left.body.next(), right.body.next()]);
  right.enqueue(Uint8Array.of(2));
  left.enqueue(Uint8Array.of(1));
  assert.deepEqual(await reads, [
    { done: false, value: Uint8Array.of(1) },
    { done: false, value: Uint8Array.of(2) },
  ]);
  left.enqueue(Uint8Array.of(3, 4));
  const waiting = right.body.next();
  const before = right.observe();
  left.cancel();
  assert.equal(left.observe().queuedBytes, 0);
  assert.deepEqual(right.observe(), before);
  right.enqueue(Uint8Array.of(5));
  assert.deepEqual(await waiting, { done: false, value: Uint8Array.of(5) });
  right.end();
  assert.deepEqual(await right.body.next(), done);
  assert.equal(right.observe().bytes, 2);
  assert.equal(left.observe().bytes, 1);
  assert.equal(left.observe().terminal, "cancel");
});

test("byte and chunk bounds reject without consuming capacity or disturbing a read", async () => {
  const source = createFixtureRequestBodyStream({ maxQueuedBytes: 2, maxQueuedChunks: 2 });
  const waiting = source.body.next();
  const pending = source.observe();
  assert.throws(() => source.enqueue("data"), TypeError);
  assert.throws(() => source.enqueue(new Uint8Array(3)), RangeError);
  const oversized = Object.defineProperty(new Uint8Array(3), "byteLength", { value: 1 });
  assert.throws(() => source.enqueue(oversized), RangeError);
  const detached = new Uint8Array(2);
  detached.buffer.transfer();
  assert.throws(() => source.enqueue(detached), TypeError);
  assert.deepEqual(source.observe(), pending);
  source.enqueue(Uint8Array.of(1));
  assert.deepEqual(await waiting, { done: false, value: Uint8Array.of(1) });

  source.enqueue(Uint8Array.of(2, 3));
  const full = source.observe();
  assert.throws(() => source.enqueue(Uint8Array.of(4)), RangeError);
  assert.deepEqual(source.observe(), full);
  source.enqueue(new Uint8Array());
  assert.throws(() => source.enqueue(new Uint8Array()), RangeError);
  assert.deepEqual(await source.body.next(), { done: false, value: Uint8Array.of(2, 3) });
  source.enqueue(Uint8Array.of(4));
  source.end();
  assert.deepEqual(await source.body.next(), { done: false, value: new Uint8Array() });
  assert.deepEqual(await source.body.next(), { done: false, value: Uint8Array.of(4) });
  assert.deepEqual(await source.body.next(), done);
  assert.equal(source.observe().bytes, 4);
});

test("invalid or unbounded configuration fails before a body is created", () => {
  for (const bad of [0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER, "2", null]) {
    assert.throws(() => createFixtureRequestBodyStream({ maxQueuedBytes: bad }), RangeError);
    assert.throws(() => createFixtureRequestBodyStream({ maxQueuedChunks: bad }), RangeError);
  }
  for (const bad of [
    null,
    [],
    { unsupported: true },
    {
      get maxQueuedBytes() {
        assert.fail();
      },
    },
  ]) {
    assert.throws(() => createFixtureRequestBodyStream(bad), TypeError);
  }
});

test("draining zero-byte chunks cannot bypass the per-body work bound", async () => {
  const source = createFixtureRequestBodyStream();
  const empty = new Uint8Array();
  for (let index = 0; index < 4096; index++) {
    source.enqueue(empty);
    await source.body.next();
  }
  const before = source.observe();
  assert.throws(() => source.enqueue(empty), RangeError);
  assert.deepEqual(source.observe(), before);
  source.end();
  assert.deepEqual(await source.body.next(), done);
  assert.equal(source.observe().chunks, 4096);
  assert.equal(source.observe().bytes, 0);
});
