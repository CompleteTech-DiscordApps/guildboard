import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { createGracefulShutdownCoordinator } from "../../apps/api/src/graceful-shutdown.ts";
import { createTestClock } from "../support/clock.mjs";
import { createHttpResponse, HttpResponseInterruptedError } from "../support/http-response.mjs";

function setup(t, drainMs = 30) {
  const clock = createTestClock();
  // Use one queue for body pulls and coordinator deadlines. TestContext restores the mocks.
  t.mock.method(performance, "now", clock.monotonicMs);
  t.mock.method(globalThis, "setTimeout", clock.setTimeout);
  t.mock.method(globalThis, "clearTimeout", clock.clearTimeout);
  t.after(() => assert.equal(clock.pendingCount(), 0));

  const events = [];
  const coordinator = createGracefulShutdownCoordinator({
    drainMs,
    reconnectMs: 10,
    flushMs: 10,
    closeSocketsWithReconnectGuidance: () => events.push("reconnect"),
    flushTelemetry: () => events.push("flush"),
  });

  function shutdown() {
    const result = coordinator.shutdown();
    assert.equal(coordinator.isAcceptingWork(), false);
    assert.equal(coordinator.shutdown(), result);
    const refused = t.mock.fn();
    assert.deepEqual(coordinator.admit(refused), { admitted: false });
    assert.equal(refused.mock.callCount(), 0);
    return result;
  }

  return { clock, events, coordinator, shutdown };
}

// Only the synthetic consumer's lifetime is observed here. No durable outcome is implied.
function stream({ clock, events }, label, { delayMs = 5, interruptAfter, cleanup } = {}) {
  const { response, observe } = createHttpResponse({
    label,
    headers: { "x-fixture": label },
    chunks: ["a", "bc"],
    clock,
    delayMs,
    interruptAfter,
  });
  let reader;
  let cancellation;
  const chunks = [];

  async function consume() {
    assert.equal(response.headers.get("x-fixture"), label);
    events.push(`${label}:headers`);
    reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          if (cancellation) {
            await cancellation;
            return "cancelled";
          }
          events.push(`${label}:end`);
          return chunks.join("");
        }
        chunks.push(new TextDecoder().decode(value));
      }
    } finally {
      if (cleanup) await cleanup;
      reader.releaseLock();
      events.push(`${label}:released`);
    }
  }

  function cancel() {
    cancellation = reader.cancel();
    return cancellation;
  }

  function checkReleased(terminal, expectedChunks) {
    assert.deepEqual(chunks, expectedChunks);
    assert.equal(response.body.locked, false);
    assert.deepEqual(observe(), {
      label,
      pulls: expectedChunks.length + 1,
      chunks: expectedChunks.length,
      bytes: new TextEncoder().encode(expectedChunks.join("")).length,
      completions: terminal === "end" ? 1 : 0,
      interruptions: terminal === "interrupted" ? 1 : 0,
      cancellations: terminal === "cancelled" ? 1 : 0,
      pending: 0,
    });
  }

  return { response, consume, chunks, cancel, observe, checkReleased };
}

function checkResult(result, pendingOperations = 0, failedOperations = 0) {
  assert.deepEqual(result, {
    drain: {
      outcome: pendingOperations ? "deadline-elapsed" : "settled",
      pendingOperations,
      failedOperations,
    },
    reconnect: "completed",
    telemetry: "completed",
  });
  assert.ok(Object.isFrozen(result.drain));
  assert.ok(Object.isFrozen(result));
}

test("shutdown after headers waits for the last chunk, end read and reader cleanup", async (t) => {
  const scenario = setup(t);
  const { clock, events, coordinator, shutdown } = scenario;
  const cleanup = Promise.withResolvers();
  const body = stream(scenario, "full", { cleanup: cleanup.promise });
  const admission = coordinator.admit(body.consume);
  assert.equal(admission.admitted, true);
  assert.deepEqual(events, ["full:headers"]);
  const stopping = shutdown();

  await clock.advanceByAsync(9);
  assert.deepEqual(body.chunks, ["a"]);
  assert.equal(body.observe().pending, 1);
  assert.deepEqual(events, ["full:headers"]);
  await clock.advanceByAsync(1);
  assert.deepEqual(body.chunks, ["a", "bc"]);
  assert.equal(body.observe().pending, 1);
  assert.deepEqual(events, ["full:headers"]);

  await clock.advanceByAsync(5);
  assert.equal(body.observe().completions, 1);
  assert.equal(body.response.body.locked, true);
  assert.deepEqual(events, ["full:headers", "full:end"]);
  cleanup.resolve();
  assert.equal(await admission.completion, "abc");
  checkResult(await stopping);
  body.checkReleased("end", ["a", "bc"]);
  assert.deepEqual(events, ["full:headers", "full:end", "full:released", "reconnect", "flush"]);
});

test("returning the response at headers leaves the same body outside drain", async (t) => {
  const scenario = setup(t);
  const { clock, events, coordinator, shutdown } = scenario;
  const body = stream(scenario, "early");
  const admission = coordinator.admit(() => body.response);
  assert.equal(admission.admitted, true);
  assert.equal(await admission.completion, body.response);
  const reading = body.consume();
  const stopping = shutdown();
  await clock.advanceByAsync(0);
  checkResult(await stopping);
  assert.deepEqual(events, ["early:headers", "reconnect", "flush"]);
  assert.equal(body.observe().pending, 1);
  assert.equal(body.observe().chunks, 0);
  assert.equal(body.response.body.locked, true);

  await clock.advanceByAsync(15);
  assert.equal(await reading, "abc");
  body.checkReleased("end", ["a", "bc"]);
  assert.deepEqual(events, ["early:headers", "reconnect", "flush", "early:end", "early:released"]);
});

test("an interrupted read rejects the caller and counts one failure after cleanup", async (t) => {
  const scenario = setup(t);
  const { clock, events, coordinator, shutdown } = scenario;
  const body = stream(scenario, "broken", { interruptAfter: 1 });
  const admission = coordinator.admit(body.consume);
  const failure = assert.rejects(admission.completion, HttpResponseInterruptedError);
  const stopping = shutdown();
  await clock.advanceByAsync(5);
  assert.deepEqual(body.chunks, ["a"]);
  assert.equal(body.observe().pending, 1);
  assert.deepEqual(events, ["broken:headers"]);
  await clock.advanceByAsync(5);
  await failure;
  checkResult(await stopping, 0, 1);
  body.checkReleased("interrupted", ["a"]);
  assert.deepEqual(events, ["broken:headers", "broken:released", "reconnect", "flush"]);
});

test("reader cancellation releases its pending pull without settling another stream", async (t) => {
  const scenario = setup(t);
  const { clock, events, coordinator, shutdown } = scenario;
  const first = stream(scenario, "first");
  const second = stream(scenario, "second", { delayMs: 7 });
  const a = coordinator.admit(first.consume);
  const b = coordinator.admit(second.consume);
  const stopping = shutdown();
  await clock.advanceByAsync(5);
  assert.equal(first.observe().pending, 1);
  assert.equal(second.observe().pending, 1);
  assert.equal(clock.pendingCount(), 3); // Two body timers and one drain deadline.
  await first.cancel();
  assert.equal(clock.pendingCount(), 2);
  // This consumer deliberately fulfills with a distinct cancellation result.
  assert.equal(await a.completion, "cancelled");
  first.checkReleased("cancelled", ["a"]);
  await clock.advanceByAsync(15);
  assert.deepEqual(second.chunks, ["a", "bc"]);
  assert.equal(second.observe().pending, 1);
  assert.deepEqual(events, ["first:headers", "second:headers", "first:released"]);

  await clock.advanceByAsync(1);
  assert.equal(await b.completion, "abc");
  checkResult(await stopping);
  second.checkReleased("end", ["a", "bc"]);
  first.checkReleased("cancelled", ["a"]);
  assert.deepEqual(events, [
    "first:headers",
    "second:headers",
    "first:released",
    "second:end",
    "second:released",
    "reconnect",
    "flush",
  ]);
});

test("cutoff retains one failure and one pending body even after its late read", async (t) => {
  const scenario = setup(t, 12);
  const { clock, events, coordinator, shutdown } = scenario;
  const fast = stream(scenario, "fast", { interruptAfter: 1 });
  const slow = stream(scenario, "slow", { delayMs: 8 });
  const early = coordinator.admit(fast.consume);
  const failure = assert.rejects(early.completion, HttpResponseInterruptedError);
  const late = coordinator.admit(slow.consume);
  const stopping = shutdown();
  await clock.advanceByAsync(11);
  await failure;
  fast.checkReleased("interrupted", ["a"]);
  assert.deepEqual(events, ["fast:headers", "slow:headers", "fast:released"]);
  await clock.advanceByAsync(1);
  const result = await stopping;
  checkResult(result, 1, 1);
  assert.deepEqual(slow.chunks, ["a"]);
  assert.equal(slow.observe().pending, 1);
  assert.deepEqual(events, ["fast:headers", "slow:headers", "fast:released", "reconnect", "flush"]);

  await clock.advanceByAsync(12);
  assert.equal(await late.completion, "abc");
  slow.checkReleased("end", ["a", "bc"]);
  assert.equal(await coordinator.shutdown(), result);
  checkResult(result, 1, 1);
  assert.deepEqual(events, [
    "fast:headers",
    "slow:headers",
    "fast:released",
    "reconnect",
    "flush",
    "slow:end",
    "slow:released",
  ]);
});

test("cutoff counts both suspended cleanup and a read that later rejects", async (t) => {
  const scenario = setup(t, 3);
  const { clock, events, coordinator, shutdown } = scenario;
  const cleanup = Promise.withResolvers();
  const stopped = stream(scenario, "stopped", { cleanup: cleanup.promise });
  const broken = stream(scenario, "broken", { interruptAfter: 1 });
  const cancelled = coordinator.admit(stopped.consume);
  const interrupted = coordinator.admit(broken.consume);
  const failure = assert.rejects(interrupted.completion, HttpResponseInterruptedError);

  await clock.advanceByAsync(5);
  assert.deepEqual(stopped.chunks, ["a"]);
  assert.deepEqual(broken.chunks, ["a"]);
  const stopping = shutdown();
  await stopped.cancel();
  await clock.advanceByAsync(2);
  assert.equal(stopped.observe().cancellations, 1);
  assert.equal(stopped.observe().pending, 0);
  assert.equal(stopped.response.body.locked, true);
  assert.equal(broken.observe().pending, 1);
  assert.deepEqual(events, ["stopped:headers", "broken:headers"]);

  await clock.advanceByAsync(1);
  const result = await stopping;
  checkResult(result, 2, 0);
  assert.deepEqual(events, ["stopped:headers", "broken:headers", "reconnect", "flush"]);
  cleanup.resolve();
  assert.equal(await cancelled.completion, "cancelled");
  stopped.checkReleased("cancelled", ["a"]);
  await clock.advanceByAsync(2);
  await failure;
  broken.checkReleased("interrupted", ["a"]);
  assert.equal(await coordinator.shutdown(), result);
  checkResult(result, 2, 0);
  assert.deepEqual(events, [
    "stopped:headers",
    "broken:headers",
    "reconnect",
    "flush",
    "stopped:released",
    "broken:released",
  ]);
});
