import assert from "node:assert/strict";
import test from "node:test";
import { ActivityReconnect } from "../../apps/activity/src/reconnect.ts";

function harness(timeout = 50) {
  const timers = new Map();
  const calls = [];
  let next = 0;
  const clock = {
    setTimeout(callback, delay) {
      const id = ++next;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
  };
  const sdk = {
    reconnect(signal) {
      const deferred = Promise.withResolvers();
      calls.push({ signal, ...deferred });
      return deferred.promise;
    },
  };
  return { adapter: new ActivityReconnect(sdk, clock, timeout), timers, calls };
}

test("timeout bounds reject malformed values without scheduling or calling the SDK", () => {
  let effects = 0;
  const sdk = {
    reconnect() {
      effects++;
    },
  };
  const clock = {
    setTimeout() {
      effects++;
    },
    clearTimeout() {
      effects++;
    },
  };
  for (const value of [
    0,
    -1,
    1.5,
    NaN,
    Infinity,
    -Infinity,
    2_147_483_648,
    "1",
    null,
    undefined,
    {},
    1n,
  ]) {
    assert.throws(() => new ActivityReconnect(sdk, clock, value), RangeError);
    assert.equal(effects, 0);
  }
  for (const value of [1, 2_147_483_647]) {
    const f = harness(value);
    const attempt = f.adapter.reconnect();
    assert.equal([...f.timers.values()][0].delay, value);
    f.adapter.offline();
    assert.equal(f.timers.size, 0);
    assert.equal(f.calls[0].signal.aborted, true);
    void attempt;
  }
});

test("overlapping attempts abort the old one; stale completion and stale timeout cannot affect the retry", async () => {
  const f = harness();
  const first = f.adapter.reconnect();
  const staleTimer = [...f.timers.values()][0].callback;
  const second = f.adapter.reconnect();
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].signal.aborted, true);
  assert.equal(f.calls[1].signal.aborted, false);
  assert.equal(f.timers.size, 1);
  f.calls[0].reject(new Error("late failure"));
  staleTimer();
  await first;
  assert.equal(f.adapter.state, "reconnecting");
  assert.equal(f.timers.size, 1);
  f.calls[1].resolve();
  await second;
  assert.equal(f.adapter.state, "connected");
  assert.equal(f.timers.size, 0);
  staleTimer();
  assert.equal(f.adapter.state, "connected");
});

test("interruption settles even when the SDK ignores abort and late success cannot undo offline", async () => {
  const f = harness();
  const attempt = f.adapter.reconnect();
  const staleTimer = [...f.timers.values()][0].callback;
  f.adapter.offline();
  await attempt;
  assert.equal(f.adapter.state, "offline");
  assert.equal(f.timers.size, 0);
  f.calls[0].resolve();
  staleTimer();
  await Promise.resolve();
  assert.equal(f.adapter.state, "offline");
});

test("synchronous SDK failure cleans up and permits a later retry", async () => {
  let calls = 0;
  const clock = { setTimeout: () => 0, clearTimeout: (id) => assert.equal(id, 0) };
  const adapter = new ActivityReconnect(
    {
      reconnect() {
        if (++calls === 1) throw new Error("failure");
        return Promise.resolve();
      },
    },
    clock,
    1,
  );
  await adapter.reconnect();
  assert.equal(adapter.state, "offline");
  await adapter.reconnect();
  assert.equal(adapter.state, "connected");
  assert.equal(calls, 2);
});

test("a deadline that fires during scheduling prevents an SDK call and releases its timer", async () => {
  let calls = 0;
  const cleared = [];
  const clock = {
    setTimeout(callback) {
      callback();
      return 0;
    },
    clearTimeout(id) {
      cleared.push(id);
    },
  };
  const adapter = new ActivityReconnect(
    {
      reconnect() {
        calls++;
      },
    },
    clock,
    1,
  );
  await adapter.reconnect();
  assert.equal(adapter.state, "timed_out");
  assert.equal(calls, 0);
  assert.deepEqual(cleared, [0]);
});

test("a scheduling failure leaves the adapter offline without starting the SDK, and retry works", async () => {
  let fail = true;
  let calls = 0;
  const clock = {
    setTimeout() {
      if (fail) throw new Error("clock unavailable");
      return 1;
    },
    clearTimeout() {},
  };
  const adapter = new ActivityReconnect(
    {
      reconnect() {
        calls++;
        return Promise.resolve();
      },
    },
    clock,
    1,
  );
  await adapter.reconnect();
  assert.equal(adapter.state, "offline");
  assert.equal(calls, 0);
  fail = false;
  await adapter.reconnect();
  assert.equal(adapter.state, "connected");
  assert.equal(calls, 1);
});

test("cleanup failure after scheduling is interrupted rejects without calling the SDK", async () => {
  for (const interrupt of ["offline", "deadline"]) {
    const timers = new Map();
    const failure = new Error("clear failed");
    let calls = 0;
    let adapter;
    const clock = {
      setTimeout(callback) {
        timers.set(1, callback);
        if (interrupt === "offline") adapter.offline();
        else callback();
        return 1;
      },
      clearTimeout() {
        throw failure;
      },
    };
    adapter = new ActivityReconnect(
      {
        reconnect: () => {
          calls++;
          return Promise.resolve();
        },
      },
      clock,
      1,
    );
    await assert.rejects(adapter.reconnect(), (error) => error === failure);
    assert.equal(adapter.state, interrupt === "offline" ? "offline" : "timed_out");
    assert.equal(timers.size, 1);
    assert.equal(calls, 0);
  }
});
