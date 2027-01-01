import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createHttpResponse, HttpResponseInterruptedError } from "../support/http-response.mjs";
import { createFixtureStreamConsumer } from "../support/fixture-stream-consumer.mjs";

async function until(predicate) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail("fixture did not reach the expected state");
}

test("pipeTo preserves backpressure until an explicitly paused write is released", async () => {
  const source = createHttpResponse({ label: "paused-pipe", chunks: ["one", "two"] });
  const sink = createFixtureStreamConsumer();
  const piping = source.response.body.pipeTo(sink.stream);

  await until(() => sink.observe().pending === 1);
  assert.deepEqual(sink.observe(), {
    writes: 1,
    bytes: 3,
    pending: 1,
    closes: 0,
    aborts: 0,
    failures: 0,
    terminal: undefined,
  });
  assert.equal(source.observe().chunks, 1);
  assert.equal(sink.releasePendingWrite(), true);
  await until(() => sink.observe().pending === 1);
  assert.equal(source.observe().chunks, 2);
  assert.equal(sink.releasePendingWrite(), true);
  await piping;

  assert.deepEqual(sink.observe(), {
    writes: 2,
    bytes: 6,
    pending: 0,
    closes: 1,
    aborts: 0,
    failures: 0,
    terminal: "close",
  });
  assert.equal(source.response.body.locked, false);
  assert.equal(sink.releasePendingWrite(), false);
});

test("pipeTo abort cancels a delayed source and leaves no clock timers", async () => {
  const clock = createTestClock();
  const source = createHttpResponse({
    label: "aborted-pipe",
    chunks: ["never-written"],
    clock,
    delayMs: 50,
  });
  const sink = createFixtureStreamConsumer();
  const controller = new AbortController();
  const piping = source.response.body.pipeTo(sink.stream, { signal: controller.signal });
  await until(() => source.observe().pending === 1);

  controller.abort("consumer left");
  await assert.rejects(piping, (error) => error === "consumer left");
  assert.equal(source.response.body.locked, false);
  assert.equal(source.observe().cancellations, 1);
  assert.equal(source.observe().pending, 0);
  assert.equal(clock.pendingCount(), 0);
  assert.deepEqual(sink.observe(), {
    writes: 0,
    bytes: 0,
    pending: 0,
    closes: 0,
    aborts: 1,
    failures: 0,
    terminal: "abort",
  });
});

test("pipeTo abort during a paused write settles after releasing that write", async () => {
  const source = createHttpResponse({ label: "aborted-paused-write", chunks: ["paused"] });
  const sink = createFixtureStreamConsumer();
  const controller = new AbortController();
  const piping = source.response.body.pipeTo(sink.stream, { signal: controller.signal });

  await until(() => sink.observe().pending === 1);
  controller.abort("consumer left");
  assert.equal(sink.observe().pending, 1);
  assert.equal(sink.releasePendingWrite(), true);
  await assert.rejects(piping, (error) => error === "consumer left");

  assert.equal(source.response.body.locked, false);
  assert.equal(sink.stream.locked, false);
  assert.deepEqual(sink.observe(), {
    writes: 1,
    bytes: 6,
    pending: 0,
    closes: 0,
    aborts: 1,
    failures: 0,
    terminal: "abort",
  });
});

test("an interrupted source aborts the destination once and releases both locks", async () => {
  const source = createHttpResponse({
    label: "interrupted-pipe",
    chunks: ["delivered", "unreachable"],
    interruptAfter: 1,
  });
  const sink = createFixtureStreamConsumer();
  const piping = source.response.body.pipeTo(sink.stream);

  await until(() => sink.observe().pending === 1);
  assert.equal(sink.releasePendingWrite(), true);
  await assert.rejects(piping, HttpResponseInterruptedError);
  assert.equal(source.response.body.locked, false);
  assert.equal(sink.stream.locked, false);
  assert.equal(source.observe().interruptions, 1);
  assert.deepEqual(sink.observe(), {
    writes: 1,
    bytes: 9,
    pending: 0,
    closes: 0,
    aborts: 1,
    failures: 0,
    terminal: "abort",
  });
});

test("a scripted destination failure cancels the source without a second terminal outcome", async () => {
  const source = createHttpResponse({ label: "sink-failure", chunks: ["first", "fails"] });
  const sink = createFixtureStreamConsumer({ failAtWrite: 2 });
  const piping = source.response.body.pipeTo(sink.stream);

  await until(() => sink.observe().pending === 1);
  assert.equal(sink.releasePendingWrite(), true);
  await assert.rejects(piping, /Scripted writable fixture failure/);
  assert.equal(source.response.body.locked, false);
  assert.equal(sink.stream.locked, false);
  assert.equal(source.observe().cancellations, 1);
  assert.deepEqual(sink.observe(), {
    writes: 2,
    bytes: 10,
    pending: 0,
    closes: 0,
    aborts: 0,
    failures: 1,
    terminal: "failure",
  });
});
