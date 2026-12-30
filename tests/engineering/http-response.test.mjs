import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createHttpResponse, HttpResponseInterruptedError } from "../support/http-response.mjs";

test("serves delayed fragments with stable metadata and split UTF-8", async () => {
  const clock = createTestClock();
  const encoded = new TextEncoder().encode("café");
  const fixture = createHttpResponse({
    label: "split-utf8",
    status: 206,
    headers: { "x-fixture": "response" },
    chunks: [encoded.slice(0, 4), encoded.slice(4)],
    clock,
    delayMs: 5,
  });
  assert.equal(fixture.response.status, 206);
  assert.equal(fixture.response.headers.get("x-fixture"), "response");
  assert.equal(fixture.response.headers.get("x-fixture"), "response");
  assert.equal([...fixture.response.headers].length, 1);
  const pending = fixture.response.text();
  await Promise.resolve();
  assert.equal(fixture.observe().pending, 1);
  await clock.advanceByAsync(5);
  assert.equal(fixture.observe().chunks, 1);
  await clock.advanceByAsync(5);
  await clock.advanceByAsync(5);
  assert.equal(await pending, "café");
  assert.deepEqual(fixture.observe(), {
    label: "split-utf8",
    pulls: 3,
    chunks: 2,
    bytes: 5,
    completions: 1,
    interruptions: 0,
    cancellations: 0,
    pending: 0,
  });
  assert.equal(clock.pendingCount(), 0);
});

test("empty streamed and bodyless responses complete without timers", async () => {
  const empty = createHttpResponse({ label: "empty", chunks: [] });
  assert.equal(await empty.response.text(), "");
  assert.equal(empty.observe().completions, 1);
  assert.equal(empty.observe().chunks, 0);

  const bodyless = createHttpResponse({ label: "no-content", status: 204 });
  assert.equal(bodyless.response.body, null);
  assert.equal(bodyless.observe().completions, 1);
  assert.equal(bodyless.observe().pending, 0);
});

test("cancellation before the first delayed fragment releases pending work", async () => {
  const clock = createTestClock();
  const fixture = createHttpResponse({
    label: "cancel-before-byte",
    chunks: ["first"],
    clock,
    delayMs: 20,
  });
  const reader = fixture.response.body.getReader();
  const read = reader.read();
  await Promise.resolve();
  assert.equal(fixture.observe().pending, 1);
  await reader.cancel("caller stopped");
  assert.deepEqual(await read, { value: undefined, done: true });
  assert.equal(fixture.observe().cancellations, 1);
  assert.equal(fixture.observe().pending, 0);
  assert.equal(clock.pendingCount(), 0);
});

test("cancellation between delayed fragments releases the next wait", async () => {
  const clock = createTestClock();
  const fixture = createHttpResponse({
    label: "cancel-between-fragments",
    chunks: ["one", "two"],
    clock,
    delayMs: 10,
  });
  const reader = fixture.response.body.getReader();
  const firstRead = reader.read();
  await clock.advanceByAsync(10);
  assert.deepEqual(await firstRead, { value: new TextEncoder().encode("one"), done: false });
  const secondRead = reader.read();
  assert.equal(fixture.observe().pending, 1);
  await reader.cancel();
  assert.deepEqual(await secondRead, { value: undefined, done: true });
  assert.equal(fixture.observe().chunks, 1);
  assert.equal(fixture.observe().pending, 0);
  assert.equal(clock.pendingCount(), 0);
});

test("interrupted reads reject with a fixed error and release pending work", async () => {
  const clock = createTestClock();
  const fixture = createHttpResponse({
    label: "interrupted",
    chunks: ["ready", "never"],
    clock,
    delayMs: 4,
    interruptAfter: 1,
  });
  const reader = fixture.response.body.getReader();
  const firstRead = reader.read();
  await clock.advanceByAsync(4);
  assert.deepEqual(await firstRead, { value: new TextEncoder().encode("ready"), done: false });
  const failedRead = reader.read();
  const failure = assert.rejects(failedRead, HttpResponseInterruptedError);
  await clock.advanceByAsync(4);
  await failure;
  assert.equal(fixture.observe().interruptions, 1);
  assert.equal(fixture.observe().pending, 0);
  assert.equal(clock.pendingCount(), 0);
});

test("cloned responses have two independent consumers", async () => {
  const clock = createTestClock();
  const fixture = createHttpResponse({
    label: "two-consumers",
    chunks: ["left", "-right"],
    clock,
    delayMs: 3,
  });
  const second = fixture.response.clone();
  const firstText = fixture.response.text();
  const secondText = second.text();
  await clock.runAllAsync();
  assert.deepEqual(await Promise.all([firstText, secondText]), ["left-right", "left-right"]);
  assert.equal(fixture.observe().completions, 1);
  assert.equal(fixture.observe().chunks, 2);
  assert.equal(fixture.observe().pending, 0);
  assert.equal(clock.pendingCount(), 0);
});

test("clock scheduling failure leaves no fixture work pending", async () => {
  const clock = createTestClock({ maxTimers: 1 });
  const blocker = clock.setTimeout(() => {}, 100);
  const fixture = createHttpResponse({
    label: "clock-capacity",
    chunks: ["not-sent"],
    clock,
    delayMs: 1,
  });
  await assert.rejects(fixture.response.text(), /Timer capacity exceeded/);
  assert.equal(fixture.observe().pending, 0);
  assert.equal(fixture.observe().chunks, 0);
  clock.clearTimeout(blocker);
});
