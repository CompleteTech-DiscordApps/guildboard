import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createHttpResponse } from "../support/http-response.mjs";
import { observeFixtureResponseLength } from "../support/fixture-response-length-observer.mjs";

async function until(predicate) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail("fixture did not reach the expected state");
}

test("counts split UTF-8 chunks as bytes and classifies an exact declared length", async () => {
  const encoded = new TextEncoder().encode("☃");
  const source = createHttpResponse({
    label: "split-text",
    chunks: [encoded.subarray(0, 2), encoded.subarray(2)],
  });
  const result = await observeFixtureResponseLength(source.response, {
    declaredLength: 3,
    maxBytes: 3,
  });

  assert.deepEqual(result, { bytes: 3, outcome: "matched" });
  assert.equal(source.response.body.locked, false);
});

test("distinguishes an empty response, a clean short end, overrun and a missing length", async () => {
  const empty = createHttpResponse({ label: "empty", chunks: [] });
  assert.deepEqual(
    await observeFixtureResponseLength(empty.response, { declaredLength: 0, maxBytes: 8 }),
    {
      bytes: 0,
      outcome: "matched",
    },
  );

  const short = createHttpResponse({ label: "short", chunks: ["ab"] });
  assert.deepEqual(
    await observeFixtureResponseLength(short.response, { declaredLength: 3, maxBytes: 8 }),
    {
      bytes: 2,
      outcome: "short",
    },
  );

  const overrun = createHttpResponse({ label: "overrun", chunks: ["abcd"] });
  assert.deepEqual(
    await observeFixtureResponseLength(overrun.response, { declaredLength: 3, maxBytes: 8 }),
    {
      bytes: 4,
      outcome: "overrun",
    },
  );

  const missing = createHttpResponse({ label: "missing", chunks: ["ok"] });
  assert.deepEqual(await observeFixtureResponseLength(missing.response, { maxBytes: 8 }), {
    bytes: 2,
    outcome: "missing-length",
  });
});

test("an explicit cancellation stays distinct after the declared byte count is reached", async () => {
  const clock = createTestClock();
  const source = createHttpResponse({
    label: "cancelled",
    chunks: ["done", "later"],
    clock,
    delayMs: 5,
  });
  const controller = new AbortController();
  const consuming = observeFixtureResponseLength(source.response, {
    declaredLength: 4,
    maxBytes: 16,
    signal: controller.signal,
  });
  await until(() => source.observe().pending === 1);
  await clock.advanceByAsync(5);
  await until(() => source.observe().chunks === 1 && source.observe().pending === 1);
  controller.abort();

  assert.deepEqual(await consuming, { bytes: 4, outcome: "cancelled" });
  assert.equal(source.response.body.locked, false);
  assert.equal(source.observe().cancellations, 1);
  assert.equal(clock.pendingCount(), 0);
});

test("an interrupted delayed wait is classified even when no bytes arrived", async () => {
  const clock = createTestClock();
  const source = createHttpResponse({
    label: "interrupted-wait",
    chunks: ["unseen"],
    clock,
    delayMs: 5,
    interruptAfter: 0,
  });
  const consuming = observeFixtureResponseLength(source.response, {
    declaredLength: 0,
    maxBytes: 16,
  });
  await until(() => source.observe().pending === 1);
  await clock.advanceByAsync(5);

  assert.deepEqual(await consuming, { bytes: 0, outcome: "interrupted" });
  assert.equal(source.response.body.locked, false);
  assert.equal(source.observe().interruptions, 1);
  assert.equal(clock.pendingCount(), 0);
});

test("an abort after a scripted interruption handles the rejected cancellation", async () => {
  const clock = createTestClock();
  const source = createHttpResponse({
    label: "interrupted-then-cancelled",
    chunks: ["unseen"],
    clock,
    delayMs: 5,
    interruptAfter: 0,
  });
  const controller = new AbortController();
  const unhandled = [];
  const onUnhandledRejection = (error) => unhandled.push(error);
  process.on("unhandledRejection", onUnhandledRejection);

  try {
    const consuming = observeFixtureResponseLength(source.response, {
      declaredLength: 0,
      maxBytes: 16,
      signal: controller.signal,
    });
    await until(() => source.observe().pending === 1);
    clock.advanceBy(5);
    await Promise.resolve();
    controller.abort();

    assert.deepEqual(await consuming, { bytes: 0, outcome: "cancelled" });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(unhandled, []);
    assert.equal(source.response.body.locked, false);
    assert.equal(source.observe().interruptions, 1);
    assert.equal(clock.pendingCount(), 0);
  } finally {
    process.off("unhandledRejection", onUnhandledRejection);
  }
});

test("an interruption after the declared count is reached is not reported as matched", async () => {
  const source = createHttpResponse({
    label: "interrupt-after-length",
    chunks: ["four"],
    interruptAfter: 1,
  });
  assert.deepEqual(
    await observeFixtureResponseLength(source.response, { declaredLength: 4, maxBytes: 8 }),
    {
      bytes: 4,
      outcome: "interrupted",
    },
  );
  assert.equal(source.response.body.locked, false);
});

test("stops after an over-budget chunk and does not read any later chunks", async () => {
  const source = createHttpResponse({ label: "over-budget", chunks: ["1234", "never"] });
  const result = await observeFixtureResponseLength(source.response, {
    declaredLength: 4,
    maxBytes: 3,
  });

  assert.deepEqual(result, { bytes: 4, outcome: "over-budget" });
  assert.equal(source.observe().chunks, 1);
  assert.equal(source.observe().cancellations, 1);
  assert.equal(source.response.body.locked, false);
});

test("separate response consumers can finish concurrently and expose counts only", async () => {
  const first = createHttpResponse({ label: "first", chunks: ["one"] });
  const second = createHttpResponse({ label: "second", chunks: ["twenty"] });
  const results = await Promise.all([
    observeFixtureResponseLength(first.response, { declaredLength: 3, maxBytes: 8 }),
    observeFixtureResponseLength(second.response, { declaredLength: 6, maxBytes: 8 }),
  ]);

  assert.deepEqual(results, [
    { bytes: 3, outcome: "matched" },
    { bytes: 6, outcome: "matched" },
  ]);
  for (const result of results) {
    assert.deepEqual(Object.keys(result).sort(), ["bytes", "outcome"]);
    assert.equal(Object.hasOwn(result, "body"), false);
  }
  assert.equal(first.response.body.locked, false);
  assert.equal(second.response.body.locked, false);
});
