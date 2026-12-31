import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import {
  createCoalescingPressureTrial,
  createMemoryQueueAdapter,
} from "../support/coalescing-pressure.mjs";

function setup(options = {}) {
  const clock = createTestClock({ initialTime: "2026-12-31T00:00:00.000Z" });
  const trial = createCoalescingPressureTrial({ clock, ...options });
  return { clock, trial };
}

test("each reader receives the newest eligible presence sample per participant", () => {
  const { clock, trial } = setup({ coalescingMs: 25 });
  trial.publishPresence("p1", { x: 1 });
  clock.advanceBy(10);
  trial.publishPresence("p1", { x: 2 });
  trial.publishPresence("p2", { x: 7 });
  clock.advanceBy(25);

  for (const reader of ["slow", "healthy"]) {
    const delivered = trial.pump(reader).filter((item) => item.kind === "presence");
    assert.deepEqual(delivered.map(({ participantId, sample }) => [participantId, sample]), [
      ["p1", { x: 2 }], ["p2", { x: 7 }],
    ]);
  }
});

test("an oversized replacement is refused without displacing the last queued sample", () => {
  const { clock, trial } = setup({ maxPresenceBytes: 30, coalescingMs: 5 });
  assert.equal(trial.publishPresence("p1", { x: 1 }).accepted, true);
  const refused = trial.publishPresence("p1", { text: "x".repeat(100) });
  assert.equal(refused.accepted, false);
  assert.equal(refused.reason, "oversized");
  clock.advanceBy(5);
  assert.deepEqual(trial.pump("healthy"), [
    { kind: "presence", participantId: "p1", sample: { x: 1 }, at: 1798675200000 },
  ]);
});

test("changing scope cancels pending presence while durable revisions remain accounted", () => {
  const { clock, trial } = setup({ coalescingMs: 5 });
  trial.publishPresence("p1", { x: 1 });
  trial.acceptDurable({ op: "a" });
  assert.equal(trial.changeScope("board-b"), 2);
  clock.advanceBy(5);
  assert.deepEqual(trial.pump("healthy"), [
    { kind: "durable", revision: 1, payload: { op: "a" } },
  ]);
  assert.equal(trial.snapshot("healthy").outcomes[0].outcome, "delivered");
});

test("a slow reader disconnects at its queue budget without slowing a healthy reader", () => {
  const { trial } = setup({ messageBudget: 2, byteBudget: 512 });
  const healthyDelivered = [];
  for (const n of [1, 2]) {
    assert.equal(trial.acceptDurable({ n }).readers.healthy, "queued");
    healthyDelivered.push(...trial.pump("healthy"));
  }
  const third = trial.acceptDurable({ n: 3 });
  assert.equal(third.readers.slow, "disconnected-gap");
  assert.equal(third.readers.healthy, "queued");
  healthyDelivered.push(...trial.pump("healthy"));
  assert.equal(trial.snapshot("slow").connected, false);
  assert.deepEqual(healthyDelivered.map((item) => item.revision), [1, 2, 3]);
  assert.deepEqual(trial.recover("slow").map((item) => item.revision), [1, 2, 3]);
  assert.ok(trial.snapshot("slow").outcomes.every((row) => row.outcome === "delivered"));
});

test("presence replacement accounts for both shrinking and growing encoded samples", () => {
  const { trial } = setup({ messageBudget: 2, byteBudget: 64, maxPresenceBytes: 128 });
  const large = { text: "x".repeat(35) };
  const small = { x: 1 };
  assert.equal(trial.publishPresence("p1", large).readers.healthy, "queued");
  assert.equal(trial.snapshot("healthy").occupancy.messages, 1);
  assert.equal(trial.publishPresence("p1", small).readers.healthy, "queued");
  const afterShrink = trial.snapshot("healthy").occupancy.bytes;
  assert.equal(trial.publishPresence("p1", large).readers.healthy, "queued");
  assert.ok(trial.snapshot("healthy").occupancy.bytes > afterShrink);
  assert.equal(trial.publishPresence("p1", { text: "y".repeat(70) }).readers.healthy, "budget");
  assert.equal(trial.snapshot("healthy").occupancy.bytes, Buffer.byteLength(JSON.stringify(large)));
});

test("a faulty adapter exposes a durable gap and recovery accounts for the lost revision", () => {
  const { trial } = setup({
    createAdapter: (reader) => createMemoryQueueAdapter({ loseRevisions: reader === "slow" ? [2] : [] }),
  });
  for (const n of [1, 2, 3]) trial.acceptDurable({ n });
  assert.deepEqual(trial.pump("slow").map((item) => item.revision), [1, 3]);
  assert.deepEqual(trial.snapshot("slow").gaps, [2]);
  assert.deepEqual(trial.snapshot("slow").outcomes.map((row) => row.outcome), ["delivered", "gap", "delivered"]);
  assert.deepEqual(trial.recover("slow").map((item) => item.revision), [2]);
  assert.ok(trial.snapshot("slow").outcomes.every((row) => row.outcome === "delivered"));
  assert.deepEqual(trial.snapshot("healthy").outcomes.map((row) => row.outcome), ["queued", "queued", "queued"]);
});

test("the durable byte budget disconnects only the over-budget reader and leaves a recoverable gap", () => {
  const { trial } = setup({ messageBudget: 10, byteBudget: 24 });
  const result = trial.acceptDurable({ text: "x".repeat(40) });
  assert.equal(result.readers.slow, "disconnected-gap");
  assert.equal(result.readers.healthy, "disconnected-gap");
  assert.deepEqual(trial.snapshot("slow").gaps, [1]);
  assert.deepEqual(trial.recover("slow").map((item) => item.revision), [1]);
});

