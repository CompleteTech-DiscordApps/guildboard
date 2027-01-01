import assert from "node:assert/strict";
import { test } from "node:test";
import { ActivityReconnect } from "../../apps/activity/src/reconnect.ts";
import { createTestClock } from "../support/clock.mjs";
import { createConnectivityFixture } from "../support/connectivity.mjs";
import { createFixtureNetworkFlaps } from "../support/fixture-network-flaps.mjs";

function start(t, options) {
  const run = createFixtureNetworkFlaps({ timeoutMs: 10, ...options });
  t.after(run.dispose);
  return run;
}

test("offline interrupts a pending SDK call and late success cannot restore connectivity", async (t) => {
  const run = start(t);
  const { adapter, clock, connectivity } = run;
  assert.ok(adapter instanceof ActivityReconnect);
  run.schedule([
    { at: 2, online: true },
    { at: 5, online: false },
  ]);

  await clock.advanceByAsync(2);
  assert.equal(connectivity.isOnline(), true);
  assert.equal(adapter.state, "reconnecting");
  assert.equal(run.attempts.length, 1);
  const [pending] = run.attempts;
  assert.equal(pending.signal.aborted, false);
  assert.equal(connectivity.pendingCount(), 1);
  assert.equal(clock.pendingCount(), 2);

  await clock.advanceByAsync(3);
  assert.equal(pending.signal.aborted, true);
  assert.equal(run.pendingReconnects, 0);
  assert.equal(adapter.state, "offline");
  assert.equal(connectivity.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
  pending.resolve();
  await clock.advanceByAsync(10);
  assert.equal(adapter.state, "offline");
  assert.deepEqual(run.transcript(), [
    { at: 0, state: "offline" },
    { at: 2, hint: true },
    { at: 2, sdkAttempt: 1 },
    { at: 2, state: "reconnecting" },
    { at: 5, hint: false },
    { at: 5, state: "offline" },
  ]);
});

test("rapid hints replace attempts and stale SDK replies cannot disturb a successful replacement", async (t) => {
  const run = start(t);
  const { clock, adapter } = run;
  run.schedule([
    { at: 0, online: true },
    { at: 1, online: false },
    { at: 1, online: true },
    { at: 1, online: true },
  ]);
  await clock.advanceByAsync(1);
  assert.equal(adapter.state, "reconnecting");
  assert.deepEqual(
    run.attempts.map(({ signal }) => signal.aborted),
    [true, true, false],
  );
  assert.equal(run.pendingReconnects, 1);
  assert.equal(clock.pendingCount(), 1);

  const [interrupted, replaced, current] = run.attempts;
  await clock.advanceByAsync(3);
  assert.equal(adapter.state, "reconnecting");
  current.resolve();
  await clock.advanceByAsync(0);
  assert.equal(adapter.state, "connected");
  assert.equal(run.pendingReconnects, 0);
  assert.equal(clock.pendingCount(), 0);
  const connected = run.transcript();
  assert.deepEqual(connected, [
    { at: 0, state: "offline" },
    { at: 0, hint: true },
    { at: 0, sdkAttempt: 1 },
    { at: 0, state: "reconnecting" },
    { at: 1, hint: false },
    { at: 1, state: "offline" },
    { at: 1, hint: true },
    { at: 1, sdkAttempt: 2 },
    { at: 1, state: "reconnecting" },
    { at: 1, hint: true },
    { at: 1, sdkAttempt: 3 },
    { at: 4, state: "connected" },
  ]);

  replaced.resolve();
  await clock.advanceByAsync(1);
  assert.equal(adapter.state, "connected");
  interrupted.reject(new Error("late failure"));
  await clock.advanceByAsync(10);
  assert.equal(adapter.state, "connected");
  assert.deepEqual(run.transcript(), connected);
  assert.equal(current.signal.aborted, false);
  assert.equal(clock.pendingCount(), 0);
});

test("SDK rejection leaves an online hint intact without starting another attempt", async (t) => {
  const run = start(t);
  run.schedule([{ at: 0, online: true }]);
  await run.clock.runNextAsync();
  run.attempts[0].reject(new Error("SDK unavailable"));
  await run.clock.advanceByAsync(20);
  assert.equal(run.connectivity.isOnline(), true);
  assert.equal(run.adapter.state, "offline");
  assert.deepEqual(run.transcript().at(-1), { at: 0, state: "offline" });
  assert.equal(run.attempts.length, 1);
  assert.equal(run.clock.pendingCount(), 0);
});

for (const online of [false, true]) {
  for (const hintFirst of [true, false]) {
    const hint = online ? "online" : "offline";
    const order = hintFirst ? "hint first" : "timeout first";
    test(`queued ${hint} and timeout at the same instant, ${order}`, async (t) => {
      const run = start(t);
      const { clock, adapter, connectivity } = run;
      const change = [{ at: 10, online }];
      run.schedule([{ at: 0, online: true }]);
      if (hintFirst) run.schedule(change);
      await clock.runNextAsync();
      if (!hintFirst) run.schedule(change);

      const [first] = run.attempts;
      await clock.advanceByAsync(9);
      assert.equal(adapter.state, "reconnecting");
      assert.equal(first.signal.aborted, false);
      assert.equal(clock.pendingCount(), 2);
      assert.equal(connectivity.pendingCount(), 1);

      // A single step exposes the deadline even when the next hint overwrites its state.
      await clock.runNextAsync();
      assert.equal(clock.monotonicMs(), 10);
      assert.equal(first.signal.aborted, true);
      if (!hintFirst) {
        assert.equal(adapter.state, "timed_out");
        assert.equal(run.pendingReconnects, 0);
        assert.equal(connectivity.pendingCount(), 1);
        await clock.runNextAsync();
      }
      const expectedState = online ? "reconnecting" : "offline";
      assert.equal(clock.monotonicMs(), 10);
      assert.equal(connectivity.pendingCount(), 0);
      assert.equal(adapter.state, expectedState);
      assert.equal(clock.pendingCount(), online ? 1 : 0);
      const expected = [];
      if (!hintFirst) expected.push({ at: 10, state: "timed_out" });
      expected.push({ at: 10, hint: online });
      if (online) expected.push({ at: 10, sdkAttempt: 2 });
      // Repeated online hints replace the attempt without changing "reconnecting".
      if (!online || !hintFirst) expected.push({ at: 10, state: expectedState });
      assert.deepEqual(
        run.transcript().filter(({ at }) => at === 10),
        expected,
      );

      first.resolve();
      await clock.advanceByAsync(0);
      assert.equal(adapter.state, expectedState);
      if (online) {
        run.attempts[1].resolve();
        await clock.advanceByAsync(0);
        assert.equal(adapter.state, "connected");
      }
      assert.equal(run.pendingReconnects, 0);
      assert.equal(clock.pendingCount(), 0);
    });
  }
}

test("disposal removes the subscription and queued work before reusing the same network", async (t) => {
  const clock = createTestClock();
  const connectivity = createConnectivityFixture({ clock });
  let oldListener;
  const old = start(t, {
    clock,
    connectivity: {
      ...connectivity,
      subscribe(listener) {
        oldListener = t.mock.fn(listener);
        return connectivity.subscribe(oldListener);
      },
    },
  });
  old.schedule([
    { at: 0, online: true },
    { at: 3, online: false },
    { at: 5, online: true },
  ]);
  await clock.runNextAsync();
  const [stale] = old.attempts;
  assert.equal(oldListener.mock.callCount(), 1);
  assert.equal(connectivity.pendingCount(), 2);
  assert.equal(clock.pendingCount(), 3);
  old.dispose();
  assert.equal(stale.signal.aborted, true);
  assert.equal(old.adapter.state, "offline");
  assert.equal(connectivity.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
  assert.throws(() => old.schedule([{ at: 0, online: true }]), /disposed/);
  await clock.advanceByAsync(0);
  assert.equal(old.pendingReconnects, 0);
  const stopped = old.transcript();

  const fresh = start(t, { clock, connectivity, timeoutMs: 20 });
  fresh.schedule([{ at: 1, online: true }]);
  await clock.runNextAsync();
  assert.equal(fresh.attempts.length, 1);
  assert.equal(oldListener.mock.callCount(), 1);
  const pending = fresh.transcript();
  old.dispose();
  stale.resolve();
  await clock.advanceByAsync(10);
  assert.equal(old.adapter.state, "offline");
  assert.deepEqual(old.transcript(), stopped);
  assert.equal(old.attempts.length, 1);
  assert.deepEqual(fresh.transcript(), pending);
  assert.equal(fresh.adapter.state, "reconnecting");
  assert.equal(fresh.pendingReconnects, 1);
  assert.equal(fresh.attempts[0].signal.aborted, false);
  assert.equal(clock.pendingCount(), 1);

  fresh.attempts[0].resolve();
  await clock.advanceByAsync(0);
  assert.equal(fresh.adapter.state, "connected");
  fresh.dispose();
  assert.equal(clock.pendingCount(), 0);
  assert.equal(connectivity.pendingCount(), 0);
});

test("invalid or oversized scripts leave the network and transcript untouched", (t) => {
  const run = start(t);
  const initial = run.transcript();
  const getter = t.mock.fn(() => ({ at: 0, online: true }));
  const accessor = Object.defineProperty([], 0, { get: getter });
  for (const script of [null, accessor, [{ online: true }], new Proxy([], { get: getter })]) {
    assert.throws(() => run.schedule(script), TypeError);
  }
  assert.throws(() => run.schedule(new Array(4_097)), RangeError);
  assert.equal(getter.mock.callCount(), 0);
  assert.deepEqual(run.transcript(), initial);
  assert.equal(run.connectivity.pendingCount(), 0);
  assert.equal(run.clock.pendingCount(), 0);
});

test("a failed burst rolls back only its own changes and disposal leaves unrelated timers", async (t) => {
  const clock = createTestClock({ maxTimers: 3 });
  const run = start(t, { clock });
  run.schedule([{ at: 4, online: true }]);
  let fired = false;
  clock.setTimeout(() => {
    fired = true;
  }, 5);
  for (const [change, error] of [
    [{ at: 2, online: 1 }, TypeError],
    [{ at: -1, online: false }, /Invalid timeout delay/],
    [{ at: 2, online: false }, /Timer capacity exceeded/],
  ]) {
    assert.throws(() => run.schedule([{ at: 1, online: true }, change]), error);
    assert.equal(run.connectivity.pendingCount(), 1);
    assert.equal(clock.pendingCount(), 2);
  }
  run.dispose();
  assert.equal(run.connectivity.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 1);
  await clock.advanceByAsync(5);
  assert.equal(fired, true);
  assert.equal(run.attempts.length, 0);
  assert.equal(clock.pendingCount(), 0);
});
