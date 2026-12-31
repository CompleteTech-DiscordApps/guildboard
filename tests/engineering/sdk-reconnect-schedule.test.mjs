import assert from "node:assert/strict";
import { test } from "node:test";
import { ActivityReconnect } from "../../apps/activity/src/reconnect.ts";
import { createTestClock, createFakeEmbeddedSdk } from "../support/index.mjs";
import { createSdkSchedule } from "../support/sdk-schedule.mjs";

function makeClient(clock, timeoutMs = 10) {
  const sdk = createFakeEmbeddedSdk();
  const schedule = createSdkSchedule({ sdk, clock });
  const requests = new Map();
  const delivered = [];
  let nextAttempt = 0;
  let adapter;

  const stopDisconnect = sdk.on("disconnect", () => {
    delivered.push("disconnect");
    adapter.offline();
  });
  const stopReconnect = sdk.on("reconnect", ({ attempt }) => {
    delivered.push(attempt);
    requests.get(attempt)?.resolve();
  });
  adapter = new ActivityReconnect(
    {
      reconnect() {
        const request = Promise.withResolvers();
        requests.set(++nextAttempt, request);
        return request.promise;
      },
    },
    clock,
    timeoutMs,
  );

  return {
    adapter,
    sdk,
    schedule,
    requests,
    delivered,
    cleanup() {
      stopDisconnect();
      stopReconnect();
      adapter.offline();
      schedule.dispose();
    },
  };
}

for (const confirmationFirst of [true, false]) {
  test(`shared scheduled SDK callbacks isolate clients with a same-time confirmation (${confirmationFirst ? "confirmation first" : "deadline first"})`, async () => {
    const clock = createTestClock({ initialTime: 0 });
    const first = makeClient(clock);
    const second = makeClient(clock);

    const secondAttempt = second.adapter.reconnect();
    second.schedule.schedule([{ at: 8, event: "reconnect", payload: { attempt: 1 } }]);
    const firstAttempt = first.adapter.reconnect();
    first.schedule.schedule([
      { at: 2, event: "disconnect" },
      { at: 4, event: "reconnect", payload: { attempt: 1 } },
    ]);

    await clock.advanceByAsync(2);
    assert.equal(first.adapter.state, "offline");
    assert.equal(second.adapter.state, "reconnecting");
    await firstAttempt;

    if (confirmationFirst) {
      first.schedule.schedule([{ at: 10, event: "reconnect", payload: { attempt: 2 } }]);
    }
    const freshAttempt = first.adapter.reconnect();
    assert.equal(first.adapter.state, "reconnecting");
    assert.equal(first.requests.size, 2);
    if (!confirmationFirst) {
      first.schedule.schedule([{ at: 10, event: "reconnect", payload: { attempt: 2 } }]);
    }

    await clock.advanceByAsync(2);
    assert.equal(first.adapter.state, "reconnecting");
    assert.equal(second.adapter.state, "reconnecting");
    assert.deepEqual(first.delivered, ["disconnect", 1]);
    // The old completion was delivered but cannot settle the fresh attempt.

    await clock.advanceByAsync(6);
    await secondAttempt;
    assert.equal(second.adapter.state, "connected");
    assert.equal(first.adapter.state, "reconnecting");

    await clock.advanceByAsync(2);
    await freshAttempt;
    assert.equal(first.adapter.state, confirmationFirst ? "connected" : "timed_out");
    assert.equal(clock.pendingCount(), 0);

    const secondRetry = second.adapter.reconnect();
    first.cleanup();
    const deliveriesAfterCleanup = [...first.delivered];
    assert.equal(second.adapter.state, "reconnecting");
    assert.equal(clock.pendingCount(), 1);
    second.schedule.schedule([{ at: 1, event: "reconnect", payload: { attempt: 2 } }]);
    await clock.advanceByAsync(1);
    await secondRetry;
    assert.equal(second.adapter.state, "connected");
    second.cleanup();
    assert.equal(clock.pendingCount(), 0);

    first.sdk.emit("disconnect");
    assert.equal(first.adapter.state, "offline");
    assert.deepEqual(first.delivered, deliveriesAfterCleanup);
  });
}

test("identical reconnect schedules have identical node:test traces", async () => {
  async function run() {
    const clock = createTestClock({ initialTime: 0 });
    const client = makeClient(clock);
    const trace = [];
    const pending = client.adapter.reconnect();
    client.schedule.schedule([{ at: 5, event: "reconnect", payload: { attempt: 1 } }]);
    trace.push(client.adapter.state);
    await clock.advanceByAsync(5);
    await pending;
    trace.push(client.adapter.state);
    client.cleanup();
    return trace;
  }
  assert.deepEqual(await run(), await run());
});
