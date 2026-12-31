import assert from "node:assert/strict";
import test from "node:test";
import { ActivityReconnect } from "../../apps/activity/src/reconnect.ts";
import { createConnectivityFixture } from "../support/connectivity.mjs";
import { createTestClock } from "../support/clock.mjs";

function makeSdk() {
  const attempts = [];
  return {
    attempts,
    sdk: {
      reconnect(signal) {
        const deferred = Promise.withResolvers();
        attempts.push({ signal, ...deferred });
        return deferred.promise;
      },
    },
  };
}

function startConsumer(connectivity, sdk, clock) {
  const adapter = new ActivityReconnect(sdk, clock, 5000);
  const attempts = [];
  const onHint = (online) => {
    if (online) attempts.push(adapter.reconnect());
    else adapter.offline();
  };
  const unsubscribe = connectivity.subscribe(onHint);
  if (connectivity.isOnline()) attempts.push(adapter.reconnect());
  return { adapter, attempts, unsubscribe };
}

test("contexts keep independent initial status and deliver queued hints on their test clock", async () => {
  const clock = createTestClock();
  const first = createConnectivityFixture({ clock, initialOnline: false });
  const second = createConnectivityFixture({ clock, initialOnline: true });
  const seenFirst = [];
  const seenSecond = [];
  first.subscribe((online) => seenFirst.push(online));
  second.subscribe((online) => seenSecond.push(online));

  first.queueChange(true, 10);
  second.queueChange(false, 20);
  assert.equal(first.isOnline(), false);
  assert.equal(second.isOnline(), true);
  assert.deepEqual(seenFirst, []);
  assert.deepEqual(seenSecond, []);

  await clock.advanceByAsync(10);
  assert.equal(first.isOnline(), true);
  assert.equal(second.isOnline(), true);
  assert.deepEqual(seenFirst, [true]);
  assert.deepEqual(seenSecond, []);
  await clock.advanceByAsync(10);
  assert.equal(second.isOnline(), false);
  assert.deepEqual(seenSecond, [false]);
  assert.equal(first.pendingCount(), 0);
  assert.equal(second.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
});

test("online is only a reachability hint while the SDK attempt is pending", async () => {
  const clock = createTestClock();
  const connectivity = createConnectivityFixture({ clock });
  const { sdk, attempts } = makeSdk();
  const consumer = startConsumer(connectivity, sdk, clock);

  connectivity.queueChange(true);
  await clock.runNextAsync();
  assert.equal(consumer.adapter.state, "reconnecting");
  assert.equal(attempts.length, 1);
  assert.equal(clock.pendingCount(), 1);

  connectivity.queueChange(false);
  await clock.runNextAsync();
  await Promise.all(consumer.attempts);
  assert.equal(attempts[0].signal.aborted, true);
  assert.equal(consumer.adapter.state, "offline");
  assert.equal(clock.pendingCount(), 0);
});

test("repeated online hints remain hints and SDK completion settles the attempt", async () => {
  const clock = createTestClock();
  const connectivity = createConnectivityFixture({ clock });
  const { sdk, attempts } = makeSdk();
  const consumer = startConsumer(connectivity, sdk, clock);

  connectivity.queueChange(true);
  await clock.runNextAsync();
  connectivity.queueChange(true);
  await clock.runNextAsync();
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].signal.aborted, true);
  assert.equal(attempts[1].signal.aborted, false);
  assert.equal(consumer.adapter.state, "reconnecting");
  assert.equal(clock.pendingCount(), 1);

  attempts[1].resolve();
  await Promise.all(consumer.attempts);
  assert.equal(consumer.adapter.state, "connected");
  assert.equal(clock.pendingCount(), 0);
});

test("disposing a subscription during dispatch suppresses its later callback", async () => {
  const clock = createTestClock();
  const connectivity = createConnectivityFixture({ clock });
  const seen = [];
  let unsubscribeSecond;
  connectivity.subscribe(() => {
    seen.push("first");
    unsubscribeSecond();
  });
  unsubscribeSecond = connectivity.subscribe(() => seen.push("second"));

  connectivity.queueChange(true);
  await clock.runNextAsync();
  assert.deepEqual(seen, ["first"]);
  assert.equal(connectivity.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
});

test("late success from an earlier attempt cannot replace the current attempt", async () => {
  const clock = createTestClock();
  const connectivity = createConnectivityFixture({ clock });
  const { sdk, attempts } = makeSdk();
  const consumer = startConsumer(connectivity, sdk, clock);

  connectivity.queueChange(true);
  await clock.runNextAsync();
  connectivity.queueChange(false);
  await clock.runNextAsync();
  connectivity.queueChange(true);
  await clock.runNextAsync();
  assert.equal(attempts.length, 2);
  assert.equal(consumer.adapter.state, "reconnecting");
  assert.equal(clock.pendingCount(), 1);

  attempts[0].resolve();
  await consumer.attempts[0];
  assert.equal(consumer.adapter.state, "reconnecting");
  assert.equal(clock.pendingCount(), 1);
  attempts[1].resolve();
  await Promise.all(consumer.attempts);
  assert.equal(consumer.adapter.state, "connected");
  assert.equal(clock.pendingCount(), 0);
});

test("an unsubscribed consumer's queued hint and late SDK success cannot change its replacement", async () => {
  const clock = createTestClock();
  const connectivity = createConnectivityFixture({ clock, initialOnline: true });
  const firstSdk = makeSdk();
  const oldConsumer = startConsumer(connectivity, firstSdk.sdk, clock);
  assert.equal(firstSdk.attempts.length, 1);

  connectivity.queueChange(false, 5);
  oldConsumer.unsubscribe();
  const replacementSdk = makeSdk();
  const replacement = startConsumer(connectivity, replacementSdk.sdk, clock);
  assert.equal(replacement.adapter.state, "reconnecting");
  assert.equal(replacementSdk.attempts.length, 1);

  await clock.advanceByAsync(5);
  assert.equal(replacement.adapter.state, "offline");
  connectivity.queueChange(true);
  await clock.runNextAsync();
  assert.equal(replacement.adapter.state, "reconnecting");
  assert.equal(replacementSdk.attempts.length, 2);
  firstSdk.attempts[0].resolve();
  await oldConsumer.attempts[0];
  assert.equal(replacement.adapter.state, "reconnecting");
  assert.equal(clock.pendingCount(), 1);

  replacementSdk.attempts[1].resolve();
  await Promise.all(replacement.attempts);
  assert.equal(replacement.adapter.state, "connected");
  assert.equal(clock.pendingCount(), 0);
});
