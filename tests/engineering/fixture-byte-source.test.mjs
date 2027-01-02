import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createFixtureByteSource } from "../support/fixture-byte-source.mjs";

const bytes = (...values) => Uint8Array.of(...values);

test("default reads pull private copies of only the specified source ranges", async () => {
  const input = bytes(99, 98, 1, 2, 3, 4, 97);
  const steps = [new Uint16Array(input.buffer, 2, 1), new DataView(input.buffer, 4, 2), "close"];
  const source = createFixtureByteSource(steps);
  input.fill(0);
  steps.length = 0;

  const reader = source.stream.getReader();
  await setImmediate();
  const before = source.observe();
  assert.ok(Object.isFrozen(before));
  assert.equal(before.pulls, 0);
  assert.deepEqual(await reader.read(), { value: bytes(1, 2), done: false });
  assert.deepEqual(await reader.read(), { value: bytes(3, 4), done: false });
  assert.deepEqual(await reader.read(), { value: undefined, done: true });
  await reader.closed;
  assert.equal(before.bytes, 0);
  assert.equal(input.byteLength, 7);
  assert.deepEqual(source.observe(), {
    pulls: 3,
    steps: 3,
    bytes: 4,
    pending: 0,
    terminal: "close",
  });
});

test("short BYOB reads drain the remainder before the next step, even into oversized views", async () => {
  const source = createFixtureByteSource([bytes(1, 2, 3, 4, 5), bytes(6, 7)]);
  const reader = source.stream.getReader({ mode: "byob" });

  for (const [size, expected, steps] of [
    [2, [1, 2], 1],
    [1, [3], 1],
    [8, [4, 5], 1],
    [8, [6, 7], 2],
  ]) {
    const buffer = new Uint8Array(size + 4).fill(99);
    const { done, value } = await reader.read(buffer.subarray(2, 2 + size));
    assert.equal(done, false);
    assert.equal(value.byteOffset, 2);
    assert.deepEqual(value, bytes(...expected));
    const guarded = new Uint8Array(size + 4).fill(99);
    guarded.set(expected, 2);
    assert.deepEqual(new Uint8Array(value.buffer), guarded);
    assert.equal(source.observe().steps, steps);
  }

  assert.deepEqual(await reader.read(new Uint8Array(3)), { value: bytes(), done: true });
  assert.deepEqual(source.observe(), {
    pulls: 5,
    steps: 2,
    bytes: 7,
    pending: 0,
    terminal: "close",
  });
});

test("one offset BYOB read can span steps to fill whole multibyte elements", async () => {
  const source = createFixtureByteSource([bytes(1), bytes(2, 3), bytes(4)]);
  const reader = source.stream.getReader({ mode: "byob" });
  const target = new Uint16Array(new ArrayBuffer(10), 2, 3);
  const { done, value } = await reader.read(target, { min: 2 });
  assert.equal(done, false);
  assert.ok(value instanceof Uint16Array);
  assert.equal(value.length, 2);
  assert.equal(value.byteOffset, 2);
  assert.deepEqual(new Uint8Array(value.buffer), bytes(0, 0, 1, 2, 3, 4, 0, 0, 0, 0));
  assert.equal((await reader.read(new Uint16Array(1))).done, true);
});

test("switching to a default reader exposes only the unread suffix", async () => {
  const source = createFixtureByteSource([bytes(1, 2, 3)]);
  const first = source.stream.getReader({ mode: "byob" });
  assert.deepEqual((await first.read(new Uint8Array(1))).value, bytes(1));
  first.releaseLock();
  const second = source.stream.getReader();
  const { value } = await second.read();
  assert.deepEqual(value, bytes(2, 3));
  assert.equal(value.buffer.byteLength, 2);
  assert.equal((await second.read()).done, true);
});

test("a partial multibyte element stays private until the default reader takes over", async () => {
  const source = createFixtureByteSource([bytes(1, 2, 3)]);
  const byob = source.stream.getReader({ mode: "byob" });
  const target = new Uint16Array(2);
  const { value } = await byob.read(target);
  assert.equal(value.length, 1);
  assert.deepEqual(new Uint8Array(value.buffer), bytes(1, 2, 0, 0));
  byob.releaseLock();

  const reader = source.stream.getReader();
  const suffix = await reader.read();
  assert.deepEqual(suffix, { value: bytes(3), done: false });
  assert.equal(suffix.value.buffer.byteLength, 1);
  assert.equal((await reader.read()).done, true);
});

for (const terminal of ["close", "error"]) {
  test(`a default reader takes over a paused BYOB read before ${terminal}`, async () => {
    const source = createFixtureByteSource(["pause", bytes(7), terminal]);
    const byob = source.stream.getReader({ mode: "byob" });
    const pending = byob.read(new Uint8Array(2));
    await setImmediate();
    assert.equal(source.observe().pending, 1);
    byob.releaseLock();
    await assert.rejects(pending, TypeError);

    const reader = source.stream.getReader();
    const read = reader.read();
    assert.equal(source.releasePendingPull(), true);
    // The first read must settle without a second read to drain the queue.
    assert.deepEqual(await Promise.race([read, setImmediate("still pending")]), {
      value: bytes(7),
      done: false,
    });
    assert.equal(source.observe().terminal, undefined);

    if (terminal === "close") {
      assert.deepEqual(await reader.read(), { value: undefined, done: true });
      await reader.closed;
    } else {
      const failure = /Scripted byte source failure/;
      await Promise.all([
        assert.rejects(reader.read(), failure),
        assert.rejects(reader.closed, failure),
      ]);
    }
    assert.deepEqual(source.observe(), { pulls: 2, steps: 3, bytes: 1, pending: 0, terminal });
  });
}

test("an empty source settles queued BYOB reads and closes once", async () => {
  const source = createFixtureByteSource([]);
  const reader = source.stream.getReader({ mode: "byob" });
  const reads = [reader.read(new Uint8Array(2)), reader.read(new Uint8Array(4))];
  for (const result of await Promise.all(reads)) {
    assert.deepEqual(result, { value: bytes(), done: true });
  }
  await reader.closed;
  await reader.cancel();
  assert.deepEqual(source.observe(), {
    pulls: 1,
    steps: 0,
    bytes: 0,
    pending: 0,
    terminal: "close",
  });
  const empty = createFixtureByteSource([]).stream.getReader();
  assert.deepEqual(await empty.read(), { value: undefined, done: true });
});

test("cancellation settles a paused BYOB read and prevents any late delivery", async () => {
  const source = createFixtureByteSource(["pause", bytes(1), "error"]);
  const reader = source.stream.getReader({ mode: "byob" });
  const read = reader.read(new Uint8Array(4));
  await setImmediate();
  assert.equal(source.observe().pending, 1);
  await reader.cancel({ reason: "synthetic cancellation" });
  assert.deepEqual(await read, { value: undefined, done: true });
  await reader.closed;
  assert.equal(source.releasePendingPull(), false);
  assert.deepEqual(source.observe(), {
    pulls: 1,
    steps: 1,
    bytes: 0,
    pending: 0,
    terminal: "cancel",
  });
});

test("cancelling before a released pull resumes wins over the next step", async () => {
  const source = createFixtureByteSource(["pause", bytes(1, 2)]);
  const reader = source.stream.getReader();
  const read = reader.read();
  await setImmediate();
  assert.equal(source.releasePendingPull(), true);
  await reader.cancel();
  assert.deepEqual(await read, { value: undefined, done: true });
  assert.deepEqual(source.observe(), {
    pulls: 1,
    steps: 1,
    bytes: 0,
    pending: 0,
    terminal: "cancel",
  });
});

test("a scripted failure follows all remaining bytes and rejects future reads", async () => {
  const source = createFixtureByteSource([bytes(1, 2, 3), "error"]);
  const reader = source.stream.getReader({ mode: "byob" });
  assert.deepEqual((await reader.read(new Uint8Array(2))).value, bytes(1, 2));
  assert.deepEqual((await reader.read(new Uint8Array(2))).value, bytes(3));
  const failure = /Scripted byte source failure/;
  await Promise.all([
    assert.rejects(reader.read(new Uint8Array(2)), failure),
    assert.rejects(reader.closed, failure),
  ]);
  await assert.rejects(reader.read(new Uint8Array(2)), failure);
  assert.deepEqual(source.observe(), {
    pulls: 3,
    steps: 2,
    bytes: 3,
    pending: 0,
    terminal: "error",
  });
});

test("a pause can hold a failure until after the first default read", async () => {
  const source = createFixtureByteSource([bytes(1), "pause", "error"]);
  const reader = source.stream.getReader();
  assert.deepEqual(await reader.read(), { value: bytes(1), done: false });
  const pending = reader.read();
  await setImmediate();
  assert.equal(source.observe().pending, 1);
  assert.equal(source.releasePendingPull(), true);
  await assert.rejects(pending, /Scripted byte source failure/);
  assert.equal(source.observe().terminal, "error");
  assert.equal(source.observe().bytes, 1);
});

test("an incomplete BYOB element at EOF records the stream failure", async () => {
  const source = createFixtureByteSource([bytes(1)]);
  const reader = source.stream.getReader({ mode: "byob" });
  await assert.rejects(reader.read(new Uint16Array(1)), TypeError);
  assert.equal(source.observe().terminal, "error");
});

test("separate streams have independent pauses, byte positions and terminal states", async () => {
  const steps = ["pause", bytes(1, 2, 3)];
  const left = createFixtureByteSource(steps);
  const right = createFixtureByteSource(steps);
  const a = left.stream.getReader();
  const b = right.stream.getReader({ mode: "byob" });
  const readA = a.read();
  const readB = b.read(new Uint8Array(1));
  await setImmediate();
  assert.equal(right.releasePendingPull(), true);
  assert.equal(right.releasePendingPull(), false);
  assert.deepEqual((await readB).value, bytes(1));
  await b.cancel();
  assert.equal(left.observe().pending, 1);
  assert.equal(left.releasePendingPull(), true);
  assert.deepEqual((await readA).value, bytes(1, 2, 3));
  assert.equal((await a.read()).done, true);
  assert.equal(left.observe().terminal, "close");
  assert.equal(right.observe().terminal, "cancel");
  assert.equal(right.observe().bytes, 1);
});

test("byte and step budgets bound the whole script before the first pull", async () => {
  const full = new Uint8Array(1_048_576);
  assert.throws(() => createFixtureByteSource([full, bytes(1)]), RangeError);
  assert.throws(() => createFixtureByteSource(Array(4_097).fill("pause")), RangeError);
  const steps = [full, ...Array(4_095).fill("pause")];
  const reader = createFixtureByteSource(steps).stream.getReader();
  assert.equal((await reader.read()).value.byteLength, 1_048_576);
  await reader.cancel();
  assert.equal(full.byteLength, 1_048_576);
});

test("invalid steps, empty chunks, holes and unreachable data are refused", () => {
  for (const steps of [
    null,
    {},
    ["unknown"],
    [bytes()],
    [new Uint8Array(new SharedArrayBuffer(1))],
    Array(1),
    Object.defineProperty([], 0, { get: () => assert.fail("unexpected script getter") }),
    ["close", bytes(1)],
    ["error", "pause"],
  ]) {
    assert.throws(() => createFixtureByteSource(steps), TypeError);
  }
});
