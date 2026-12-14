import assert from "node:assert/strict";
import test from "node:test";
import { ActivityReconnect } from "../../apps/activity/src/reconnect.ts";

function fixture() {
  let timer;
  let resolve;
  let reject;
  let signal;
  const clock = {
    setTimeout(callback) {
      timer = callback;
      return callback;
    },
    clearTimeout(handle) {
      if (timer === handle) timer = undefined;
    },
  };
  const sdk = {
    reconnect(value) {
      signal = value;
      return new Promise((success, failure) => {
        resolve = success;
        reject = failure;
      });
    },
  };
  return {
    adapter: new ActivityReconnect(sdk, clock, 5000),
    expire: () => timer(),
    resolve: () => resolve(),
    reject: () => reject(new Error("offline")),
    signal: () => signal,
    timer: () => timer,
  };
}

test("reconnect stays pending until the SDK confirms success", async () => {
  const f = fixture();
  const pending = f.adapter.reconnect();
  assert.equal(f.adapter.state, "reconnecting");
  f.resolve();
  await pending;
  assert.equal(f.adapter.state, "connected");
  assert.equal(f.timer(), undefined);
});

test("timeout aborts the attempt and ignores a late confirmation", async () => {
  const f = fixture();
  const pending = f.adapter.reconnect();
  f.expire();
  assert.equal(f.adapter.state, "timed_out");
  assert.equal(f.signal().aborted, true);
  await pending;
  f.resolve();
  await Promise.resolve();
  assert.equal(f.adapter.state, "timed_out");
  const retry = f.adapter.reconnect();
  f.resolve();
  await retry;
  assert.equal(f.adapter.state, "connected");
});

test("offline cancels a pending attempt and an SDK failure remains offline", async () => {
  const f = fixture();
  const pending = f.adapter.reconnect();
  f.adapter.offline();
  assert.equal(f.signal().aborted, true);
  f.resolve();
  await pending;
  assert.equal(f.adapter.state, "offline");
  const retry = f.adapter.reconnect();
  f.reject();
  await retry;
  assert.equal(f.adapter.state, "offline");
  assert.equal(f.timer(), undefined);
});

test("normal offline, reconnecting, connected sequence uses injected SDK and deadline", async () => {
  const calls = [];
  let confirm;
  let timer;
  const sdk = {
    reconnect(signal) {
      calls.push(["sdk", signal.aborted]);
      return new Promise((resolve) => {
        confirm = resolve;
      });
    },
  };
  const clock = {
    setTimeout(callback, milliseconds) {
      calls.push(["schedule", milliseconds]);
      timer = callback;
      return callback;
    },
    clearTimeout(handle) {
      assert.equal(handle, timer);
      calls.push(["clear"]);
    },
  };
  const adapter = new ActivityReconnect(sdk, clock, 2500);
  assert.equal(adapter.state, "offline");
  const attempt = adapter.reconnect();
  assert.equal(adapter.state, "reconnecting");
  assert.deepEqual(calls, [
    ["schedule", 2500],
    ["sdk", false],
  ]);
  confirm();
  await attempt;
  assert.equal(adapter.state, "connected");
  assert.deepEqual(calls, [["schedule", 2500], ["sdk", false], ["clear"]]);
});

test("a retry started during cancellation retains ownership and reconnects", async () => {
  const callbacks = new Map();
  const requests = [];
  let next = 0;
  const clock = {
    setTimeout(callback) {
      const handle = ++next;
      callbacks.set(handle, callback);
      return handle;
    },
    clearTimeout(handle) {
      callbacks.delete(handle);
    },
  };
  let adapter;
  let retry;
  const sdk = {
    reconnect(signal) {
      const request = Promise.withResolvers();
      requests.push(request);
      if (requests.length === 1) {
        signal.addEventListener(
          "abort",
          () => {
            retry = adapter.reconnect();
          },
          { once: true },
        );
      }
      return request.promise;
    },
  };
  adapter = new ActivityReconnect(sdk, clock, 5000);
  const first = adapter.reconnect();
  adapter.offline();
  assert.equal(adapter.state, "reconnecting");
  assert.equal(callbacks.size, 1);
  requests[1].resolve();
  await retry;
  await first;
  assert.equal(adapter.state, "connected");
  assert.equal(callbacks.size, 0);
});
