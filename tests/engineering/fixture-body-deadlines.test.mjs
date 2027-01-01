import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import { createTestClock, MAX_TIMER_DELAY_MS } from "../support/clock.mjs";
import { readFixtureBody } from "../support/fixture-body-deadlines.mjs";
import { createHttpResponse } from "../support/http-response.mjs";

const budgets = { firstByteMs: 10, idleMs: 5, totalMs: 30, maxBytes: 32, maxEmptyChunks: 2 };

function setup(script, clock = createTestClock({ initialMonotonicMs: 800, available: false })) {
  const { response, observe } = createHttpResponse({ label: "fixture", clock, ...script });
  const controller = new AbortController();
  const { signal } = controller;
  return {
    clock,
    response,
    observe,
    signal,
    abort: () => controller.abort("private reason"),
    read: (options) => readFixtureBody(response, { clock, signal, ...budgets, ...options }),
  };
}

function delayTimers(clock, lagMs) {
  return {
    ...clock,
    setTimeout: (callback, delayMs) => clock.setTimeout(callback, delayMs + lagMs),
  };
}

function assertReleased(source, cancellations = 0, otherTimers = 0) {
  assert.equal(source.response.body?.locked ?? false, false);
  assert.equal(getEventListeners(source.signal, "abort").length, 0);
  assert.equal(source.observe().pending, 0);
  assert.equal(source.observe().cancellations, cancellations);
  assert.equal(source.clock.pendingCount(), otherTimers);
}

function assertTranscript(actual, outcome, elapsedMs, bytes, deadline = null, emptyChunks = 0) {
  assert.deepEqual(actual, { outcome, deadline, elapsedMs, bytes, emptyChunks });
  assert.ok(Object.isFrozen(actual));
}

test("silence expires at the first-byte deadline even when idle is shorter", async () => {
  const source = setup({ chunks: ["unread"], delayMs: 20 });
  const reading = source.read();
  await source.clock.advanceByAsync(9);
  assert.equal(source.observe().pending, 1);
  assert.equal(source.response.body.locked, true);
  assert.equal(getEventListeners(source.signal, "abort").length, 1);
  await source.clock.advanceByAsync(1);
  assertTranscript(await reading, "timeout", 10, 0, "first-byte");
  assert.equal(source.observe().chunks, 0);
  assertReleased(source, 1);
});

test("empty chunks cannot satisfy or move the first-byte deadline", async () => {
  const source = setup({ chunks: ["", "", "late"], delayMs: 4 });
  const reading = source.read();
  await source.clock.advanceByAsync(10);
  assertTranscript(await reading, "timeout", 10, 0, "first-byte", 2);
  assertReleased(source, 1);
});

test("idle starts on the first byte and empty chunks cannot refresh it", async () => {
  const source = setup({ chunks: ["a", "", "late"], delayMs: 4 });
  const reading = source.read();
  await source.clock.advanceByAsync(8);
  assert.equal(source.observe().chunks, 2);
  await source.clock.advanceByAsync(1);
  assertTranscript(await reading, "timeout", 9, 1, "idle", 1);
  assertReleased(source, 1);
});

test("idle also bounds the wait for EOF after the last byte", async () => {
  const source = setup({ chunks: ["abc"], delayMs: 7 });
  const reading = source.read();
  await source.clock.advanceByAsync(12);
  assertTranscript(await reading, "timeout", 12, 3, "idle");
  assert.equal(source.observe().completions, 0);
  assertReleased(source, 1);
});

test("progress one tick inside each idle window can outlast the first-byte budget", async () => {
  const source = setup({ chunks: ["é", "private", "x", "z"], delayMs: 4 });
  const reading = source.read({ maxBytes: 11, totalMs: 21 });
  await source.clock.advanceByAsync(19);
  assert.equal(source.observe().bytes, 11);
  assert.equal(source.observe().pending, 1);
  await source.clock.advanceByAsync(1);
  assertTranscript(await reading, "complete", 20, 11);
  assert.equal(source.observe().completions, 1);
  assertReleased(source);
});

test("the total deadline stays anchored during progress and while waiting for EOF", async () => {
  for (const totalMs of [3, 14, 18]) {
    const source = setup({ chunks: ["a", "b", "c", "d"], delayMs: 4 });
    const reading = source.read({ totalMs });
    await source.clock.advanceByAsync(totalMs - 1);
    assert.equal(source.observe().pending, 1);
    await source.clock.advanceByAsync(1);
    assertTranscript(await reading, "timeout", totalMs, Math.floor(totalMs / 4), "total");
    assertReleased(source, 1);
  }
});

test("total wins a tie with a phase deadline and a byte due at the cutoff", async () => {
  const source = setup({ chunks: ["late"], delayMs: 10 });
  const reading = source.read({ totalMs: 10 });
  await source.clock.advanceByAsync(10);
  assertTranscript(await reading, "timeout", 10, 0, "total");
  assert.equal(source.observe().chunks, 0);
  assertReleased(source, 1);
});

test("a delayed timer cannot admit a byte at the monotonic cutoff", async () => {
  const source = setup({ chunks: ["a", "late"], delayMs: 4 });
  const { clock } = source;
  const reading = source.read({ clock: delayTimers(clock, 1), idleMs: 4 });
  await clock.advanceByAsync(8);
  assert.equal(source.observe().chunks, 2);
  assertTranscript(await reading, "timeout", 8, 1, "idle");
  assertReleased(source, 1);
});

test("cancellation and expiry on the same tick settle once in clock FIFO order", async () => {
  for (const abortFirst of [true, false]) {
    const source = setup({ chunks: ["late"], delayMs: 12 });
    if (abortFirst) source.clock.setTimeout(source.abort, 10);
    const reading = source.read();
    if (!abortFirst) source.clock.setTimeout(source.abort, 10);
    await source.clock.advanceByAsync(10);
    assert.equal(source.signal.aborted, true);
    if (abortFirst) assertTranscript(await reading, "cancelled", 10, 0);
    else assertTranscript(await reading, "timeout", 10, 0, "first-byte");
    assertReleased(source, 1);
  }
});

test("stale and late callbacks cannot cancel a refreshed read or disturb another reader", async () => {
  const first = setup({ chunks: ["a", "b"], delayMs: 4 });
  const { clock } = first;
  const second = setup({ chunks: ["normal", "read"], delayMs: 4 }, clock);
  const callbacks = [];
  const observedClock = {
    ...clock,
    setTimeout(callback, delayMs) {
      callbacks.push(callback);
      return clock.setTimeout(callback, delayMs);
    },
  };
  const reading = first.read({ clock: observedClock, firstByteMs: 6 });
  const other = second.read();
  await clock.advanceByAsync(6);
  callbacks[0]();
  assert.equal(first.observe().pending, 1);
  assert.equal(first.observe().cancellations, 0);
  await clock.advanceByAsync(2);
  first.abort();
  assertTranscript(await reading, "cancelled", 8, 2);
  assertReleased(first, 1, 2);
  assert.equal(second.response.body.locked, true);
  assert.equal(getEventListeners(second.signal, "abort").length, 1);

  const snapshot = first.observe();
  for (const callback of [...callbacks]) callback();
  await clock.advanceByAsync(40);
  assert.deepEqual(first.observe(), snapshot);
  assertTranscript(await other, "complete", 12, 10);
  assertReleased(first, 1);
  assertReleased(second);
});

test("a timed-out clone settles at its own deadline while the other branch keeps reading", async () => {
  const source = setup({ chunks: ["a", "b", "c"], delayMs: 5 });
  const { clock } = source;
  const clone = source.response.clone();
  const { signal } = new AbortController();
  const reading = readFixtureBody(clone, { clock, signal, ...budgets, firstByteMs: 4 });
  const other = source.read({ idleMs: 6 });
  await clock.advanceByAsync(4);
  const result = await Promise.race([reading, Promise.resolve("still pending")]);
  assertTranscript(result, "timeout", 4, 0, "first-byte");
  assert.equal(clone.body.locked, false);
  assert.equal(getEventListeners(signal, "abort").length, 0);
  assert.equal(source.observe().pending, 1);
  assert.equal(source.observe().cancellations, 0);
  assert.equal(clock.pendingCount(), 2);

  await clock.advanceByAsync(16);
  assertTranscript(await other, "complete", 20, 3);
  assertReleased(source);
});

test("a stream interruption preserves only the counts and releases the lock", async () => {
  const source = setup({ chunks: ["private", "unread"], delayMs: 3, interruptAfter: 1 });
  const reading = source.read();
  await source.clock.advanceByAsync(6);
  assertTranscript(await reading, "interrupted", 6, 7);
  assert.equal(source.observe().interruptions, 1);
  assertReleased(source);
});

test("a shared interruption times out only the reader at its first-byte cutoff", async () => {
  const source = setup({ delayMs: 10, interruptAfter: 0 });
  const { clock, signal } = source;
  const clone = source.response.clone();
  const other = readFixtureBody(clone, { clock, signal, ...budgets, firstByteMs: 11 });
  // Register the source's interruption before the reader's timer on the same tick.
  await clock.advanceByAsync(0);
  assert.equal(source.observe().pending, 1);
  const reading = source.read();
  await clock.advanceByAsync(10);
  assert.equal(source.observe().interruptions, 1);
  assertTranscript(await other, "interrupted", 10, 0);
  assertTranscript(await reading, "timeout", 10, 0, "first-byte");
  assert.equal(clone.body.locked, false);
  assertReleased(source);
});

for (const [deadline, options] of [
  ["total", { totalMs: 7 }],
  ["idle", { idleMs: 4 }],
]) {
  test(`a delayed timer still enforces the ${deadline} deadline on interruption`, async () => {
    const source = setup({ chunks: ["a"], delayMs: 4, interruptAfter: 1 });
    const reading = source.read({ clock: delayTimers(source.clock, 2), ...options });
    await source.clock.advanceByAsync(8);
    assert.equal(source.observe().interruptions, 1);
    assertTranscript(await reading, "timeout", 8, 1, deadline);
    assertReleased(source);
  });
}

test("byte and empty-chunk bounds are cumulative, including immediate fragments", async () => {
  const exact = setup({ chunks: ["", "é", "", "a"] });
  assertTranscript(await exact.read({ maxBytes: 3 }), "complete", 0, 3, null, 2);
  assertReleased(exact);

  const oversized = setup({ chunks: ["é", "ab", "never"] });
  assertTranscript(await oversized.read({ maxBytes: 3 }), "byte-limit", 0, 2);
  assert.equal(oversized.observe().pulls, 2);
  assertReleased(oversized, 1);

  const empty = setup({ chunks: ["", "a", "", "", "never"] });
  assertTranscript(await empty.read(), "empty-limit", 0, 1, null, 2);
  assert.equal(empty.observe().pulls, 4);
  assertReleased(empty, 1);
});

test("a non-byte chunk cannot claim progress or bypass the byte bound", async () => {
  const clock = createTestClock();
  const { signal } = new AbortController();
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue({ byteLength: 1 });
      controller.close();
    },
  });
  const result = await readFixtureBody(new Response(body), { clock, signal, ...budgets });
  assertTranscript(result, "interrupted", 0, 0);
  assert.equal(body.locked, false);
  assert.equal(getEventListeners(signal, "abort").length, 0);
  assert.equal(clock.pendingCount(), 0);
});

test("empty streams and bodyless responses complete without a first byte", async () => {
  for (const script of [{ chunks: [] }, { status: 204 }]) {
    const source = setup(script);
    assertTranscript(await source.read(), "complete", 0, 0);
    assertReleased(source);
  }
});

test("pre-cancellation and invalid options leave the source untouched", async () => {
  const source = setup({ chunks: ["never"], delayMs: 1 });
  for (const key of Object.keys(budgets)) {
    for (const value of [undefined, 0, -1, 1.5, "1", NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      await assert.rejects(source.read({ [key]: value }), RangeError);
    }
  }
  for (const key of ["firstByteMs", "idleMs", "totalMs"]) {
    await assert.rejects(source.read({ [key]: MAX_TIMER_DELAY_MS + 1 }), RangeError);
  }
  await assert.rejects(source.read({ clock: {} }), TypeError);
  await assert.rejects(source.read({ signal: {} }), TypeError);
  await assert.rejects(source.read({ typo: 1 }), TypeError);
  source.abort();
  assertTranscript(await source.read(), "cancelled", 0, 0);
  assert.equal(source.response.bodyUsed, false);
  assert.equal(source.observe().pulls, 0);
  assertReleased(source);
});

test("a refused second read leaves the current owner and its deadline intact", async () => {
  const source = setup({ chunks: ["only"], delayMs: 2 });
  const reading = source.read();
  await source.clock.advanceByAsync(0);
  await assert.rejects(source.read(), TypeError);
  assert.equal(source.response.body.locked, true);
  assert.equal(source.clock.pendingCount(), 2);
  await source.clock.advanceByAsync(4);
  assertTranscript(await reading, "complete", 4, 4);
  await assert.rejects(source.read(), TypeError);
  assertReleased(source);
});

test("deadline registration failure releases the lock and listener but keeps other timers", async () => {
  const source = setup({ chunks: ["never"] }, createTestClock({ maxTimers: 1 }));
  const other = source.clock.setTimeout(() => {}, 20);
  await assert.rejects(source.read(), /Timer capacity exceeded/);
  assert.equal(source.observe().pulls, 0);
  assertReleased(source, 0, 1);
  source.clock.clearTimeout(other);
});
