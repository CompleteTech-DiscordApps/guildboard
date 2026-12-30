import assert from "node:assert/strict";
import { test } from "node:test";
import { createObservedFakeEmbeddedSdk } from "../support/sdk-listeners.mjs";

test("repeated mount and dispose leaves no active registrations", () => {
  const fixture = createObservedFakeEmbeddedSdk();
  const calls = [];

  for (let mount = 0; mount < 3; mount += 1) {
    const lifecycle = fixture.beginLifecycle();
    lifecycle.on("ready", () => calls.push(mount));
    assert.deepEqual(lifecycle.snapshot(), {
      activeRegistrations: 1,
      callbackDeliveries: 0,
    });
    lifecycle.emit("ready", { mount });
    lifecycle.dispose();
    lifecycle.dispose();
    assert.deepEqual(lifecycle.snapshot(), {
      activeRegistrations: 0,
      callbackDeliveries: 1,
    });
  }

  assert.deepEqual(calls, [0, 1, 2]);
});

test("two consumers receive the same event and duplicate unsubscribe is harmless", () => {
  const lifecycle = createObservedFakeEmbeddedSdk().beginLifecycle();
  const calls = [];
  const offFirst = lifecycle.on("viewport", () => calls.push("first"));
  lifecycle.on("viewport", () => calls.push("second"));

  lifecycle.emit("viewport", { width: 640 });
  offFirst();
  offFirst();
  lifecycle.emit("viewport", { width: 800 });

  assert.deepEqual(calls, ["first", "second", "second"]);
  assert.deepEqual(lifecycle.snapshot(), {
    activeRegistrations: 1,
    callbackDeliveries: 3,
  });
});

test("removing a registration during delivery preserves snapshot dispatch", () => {
  const lifecycle = createObservedFakeEmbeddedSdk().beginLifecycle();
  const calls = [];
  let offSecond;
  lifecycle.on("layout", () => {
    calls.push("first");
    offSecond();
  });
  offSecond = lifecycle.on("layout", () => calls.push("second"));

  lifecycle.emit("layout", { mode: "initial" });
  lifecycle.emit("layout", { mode: "after-removal" });

  assert.deepEqual(calls, ["first", "second", "first"]);
  assert.deepEqual(lifecycle.snapshot(), {
    activeRegistrations: 1,
    callbackDeliveries: 3,
  });
});

test("dispose during delivery removes subscriptions after the current dispatch snapshot", () => {
  const lifecycle = createObservedFakeEmbeddedSdk().beginLifecycle();
  const calls = [];
  lifecycle.on("disconnect", () => {
    calls.push("teardown-started");
    lifecycle.dispose();
  });
  lifecycle.on("disconnect", () => calls.push("teardown-peer"));

  lifecycle.emit("disconnect", { reason: "synthetic" });
  lifecycle.emit("disconnect", { reason: "after-dispose" });

  assert.deepEqual(calls, ["teardown-started", "teardown-peer"]);
  assert.deepEqual(lifecycle.snapshot(), {
    activeRegistrations: 0,
    callbackDeliveries: 2,
  });
});

test("independent fixtures keep lifecycle counts separate", () => {
  const left = createObservedFakeEmbeddedSdk().beginLifecycle();
  const right = createObservedFakeEmbeddedSdk().beginLifecycle();
  left.on("reconnect", () => {});
  right.on("reconnect", () => {});

  left.emit("reconnect");
  left.dispose();

  assert.deepEqual(left.snapshot(), {
    activeRegistrations: 0,
    callbackDeliveries: 1,
  });
  assert.deepEqual(right.snapshot(), {
    activeRegistrations: 1,
    callbackDeliveries: 0,
  });
});

test("lifecycles from one observer isolate listeners and authorization queues", async () => {
  const observer = createObservedFakeEmbeddedSdk();
  const left = observer.beginLifecycle();
  const right = observer.beginLifecycle();
  const calls = [];
  left.on("ready", () => calls.push("left"));
  right.on("ready", () => calls.push("right"));
  left.queueAuthorization({ status: "grant", code: "left-code" });
  right.queueAuthorization({ status: "grant", code: "right-code" });

  right.emit("ready");
  assert.deepEqual(calls, ["right"]);
  assert.deepEqual(left.snapshot(), { activeRegistrations: 1, callbackDeliveries: 0 });
  assert.deepEqual(right.snapshot(), { activeRegistrations: 1, callbackDeliveries: 1 });
  assert.deepEqual(await right.authorize(), { status: "grant", code: "right-code" });
  right.dispose();
  left.emit("ready");
  right.emit("ready");
  assert.deepEqual(calls, ["right", "left"]);
  assert.deepEqual(left.snapshot(), { activeRegistrations: 1, callbackDeliveries: 1 });
  assert.deepEqual(right.snapshot(), { activeRegistrations: 0, callbackDeliveries: 1 });
  assert.deepEqual(await left.authorize(), { status: "grant", code: "left-code" });
  await assert.rejects(right.authorize(), { code: "UNEXPECTED_CALL" });
  await assert.rejects(left.authorize(), { code: "UNEXPECTED_CALL" });
});

test("a deliberately leaking consumer is observable after unmount", () => {
  const lifecycle = createObservedFakeEmbeddedSdk().beginLifecycle();
  lifecycle.on("ready", () => {}); // Synthetic consumer omits its unsubscribe.

  lifecycle.emit("ready");
  const afterUnmount = lifecycle.snapshot();

  assert.deepEqual(afterUnmount, {
    activeRegistrations: 1,
    callbackDeliveries: 1,
  });
  assert.notEqual(afterUnmount.activeRegistrations, 0);
});

test("authorization and event behavior remain available through the lifecycle facade", async () => {
  const lifecycle = createObservedFakeEmbeddedSdk().beginLifecycle();
  const values = [];
  assert.throws(() => lifecycle.on("ready", null), TypeError);
  assert.throws(() => lifecycle.emit("unknown", {}), { code: "UNEXPECTED_CALL" });
  assert.throws(() => lifecycle.queueAuthorization({ status: "grant" }), TypeError);
  lifecycle.on("ready", (payload) => values.push(payload.nested.value));
  const input = { nested: { value: "ready" } };
  lifecycle.emit("ready", input);
  input.nested.value = "changed";
  lifecycle.queueAuthorization({ status: "grant", code: "synthetic-code" });

  assert.deepEqual(values, ["ready"]);
  assert.deepEqual(await lifecycle.authorize(), {
    status: "grant",
    code: "synthetic-code",
  });
  await assert.rejects(lifecycle.authorize(), { code: "UNEXPECTED_CALL" });
  assert.deepEqual(lifecycle.snapshot(), {
    activeRegistrations: 1,
    callbackDeliveries: 1,
  });
});
