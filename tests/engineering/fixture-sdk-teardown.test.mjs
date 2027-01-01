import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeSdkTeardown } from "../support/fixture-sdk-teardown.mjs";

const event = "viewport";

test("events continue during pending removal and removal then detaches only its listener", async () => {
  const sdk = createFakeSdkTeardown();
  const calls = [];
  const handle = sdk.on(event, (payload) => calls.push(payload.value));
  const removing = sdk.requestRemoval(handle);

  assert.deepEqual(sdk.snapshot(), { activeListeners: 1, pendingRemovals: 1 });
  sdk.emit(event, { value: "pending" });
  assert.deepEqual(calls, ["pending"]);
  sdk.resolveRemoval(handle);
  await removing;
  assert.deepEqual(sdk.snapshot(), { activeListeners: 0, pendingRemovals: 0 });
  sdk.emit(event, { value: "removed" });
  assert.deepEqual(calls, ["pending"]);
  sdk.cleanup();
});

test("failed removal leaves listener active and retry can finish", async () => {
  const sdk = createFakeSdkTeardown();
  const calls = [];
  const handle = sdk.on(event, (payload) => calls.push(payload.value));
  const first = sdk.requestRemoval(handle);
  const failure = new Error("synthetic removal failure");
  sdk.rejectRemoval(handle, failure);

  await assert.rejects(first, (error) => error === failure);
  assert.deepEqual(sdk.snapshot(), { activeListeners: 1, pendingRemovals: 0 });
  sdk.emit(event, { value: "still-active" });
  const retry = sdk.requestRemoval(handle);
  sdk.resolveRemoval(handle);
  await retry;
  sdk.emit(event, { value: "removed" });
  assert.deepEqual(calls, ["still-active"]);
  assert.deepEqual(sdk.snapshot(), { activeListeners: 0, pendingRemovals: 0 });
  sdk.cleanup();
});

test("same callback registrations have distinct identity and stale removal preserves remount", async () => {
  const sdk = createFakeSdkTeardown();
  const calls = [];
  const listener = (payload) => calls.push(payload.value);
  const oldHandle = sdk.on(event, listener);
  const staleRemoval = sdk.requestRemoval(oldHandle);
  const newHandle = sdk.on(event, listener);
  assert.notEqual(oldHandle, newHandle);

  sdk.emit(event, { value: "both" });
  assert.deepEqual(calls, ["both", "both"]);
  sdk.resolveRemoval(oldHandle);
  await staleRemoval;
  sdk.emit(event, { value: "new-only" });
  assert.deepEqual(calls, ["both", "both", "new-only"]);
  assert.deepEqual(sdk.snapshot(), { activeListeners: 1, pendingRemovals: 0 });
  const finalRemoval = sdk.requestRemoval(newHandle);
  sdk.resolveRemoval(newHandle);
  await finalRemoval;
  sdk.cleanup();
});

test("two fixture instances isolate listeners and pending removals", async () => {
  const first = createFakeSdkTeardown();
  const second = createFakeSdkTeardown();
  const calls = [];
  const a = first.on(event, (payload) => calls.push(`a:${payload.value}`));
  const b = second.on(event, (payload) => calls.push(`b:${payload.value}`));
  const removing = first.requestRemoval(a);

  first.emit(event, { value: "one" });
  second.emit(event, { value: "two" });
  assert.deepEqual(calls, ["a:one", "b:two"]);
  first.resolveRemoval(a);
  await removing;
  first.emit(event, { value: "gone" });
  second.emit(event, { value: "still-here" });
  assert.deepEqual(calls, ["a:one", "b:two", "b:still-here"]);
  assert.deepEqual(first.snapshot(), { activeListeners: 0, pendingRemovals: 0 });
  assert.deepEqual(second.snapshot(), { activeListeners: 1, pendingRemovals: 0 });
  first.cleanup();
  second.cleanup();
});

test("reentrant removal requests coalesce while a callback is being delivered", async () => {
  const sdk = createFakeSdkTeardown();
  let first;
  let second;
  let handle;
  const calls = [];
  handle = sdk.on(event, () => {
    calls.push("called");
    first ??= sdk.requestRemoval(handle);
    second ??= sdk.requestRemoval(handle);
  });

  sdk.emit(event, {});
  assert.equal(first, second);
  assert.deepEqual(calls, ["called"]);
  assert.deepEqual(sdk.snapshot(), { activeListeners: 1, pendingRemovals: 1 });
  sdk.resolveRemoval(handle);
  await first;
  sdk.emit(event, {});
  assert.deepEqual(calls, ["called"]);
  sdk.cleanup();
});

test("cleanup removes active listeners and makes late completions harmless", async () => {
  const sdk = createFakeSdkTeardown();
  const calls = [];
  const handle = sdk.on(event, () => calls.push("called"));
  const removing = sdk.requestRemoval(handle);
  sdk.cleanup();
  assert.deepEqual(sdk.snapshot(), { activeListeners: 0, pendingRemovals: 0 });
  assert.doesNotThrow(() => sdk.resolveRemoval(handle));
  assert.doesNotThrow(() => sdk.rejectRemoval(handle, new Error("late failure")));
  await removing;
  assert.throws(() => sdk.emit(event, {}), /disposed/i);
  assert.deepEqual(calls, []);
  assert.throws(() => sdk.on(event, () => {}), /disposed/i);
});

test("repeated mount and unmount cycles release each exact registration", async () => {
  const sdk = createFakeSdkTeardown({ maxOwnedRegistrations: 2 });
  const calls = [];
  for (let cycle = 0; cycle < 12; cycle += 1) {
    const handle = sdk.on(event, () => calls.push(cycle));
    const removing = sdk.requestRemoval(handle);
    assert.deepEqual(sdk.snapshot(), { activeListeners: 1, pendingRemovals: 1 });
    sdk.resolveRemoval(handle);
    await removing;
    assert.deepEqual(sdk.snapshot(), { activeListeners: 0, pendingRemovals: 0 });
  }
  sdk.emit(event, {});
  assert.deepEqual(calls, []);
  sdk.cleanup();
});

test("ownership is bounded and refused registration has no listener side effect", () => {
  const sdk = createFakeSdkTeardown({ maxOwnedRegistrations: 1 });
  const first = sdk.on(event, () => {});
  assert.throws(() => sdk.on(event, () => {}), /capacity|limit/i);
  assert.deepEqual(sdk.snapshot(), { activeListeners: 1, pendingRemovals: 0 });
  const removing = sdk.requestRemoval(first);
  sdk.resolveRemoval(first);
  return removing.then(() => {
    assert.throws(() => sdk.on(event, null), TypeError);
    assert.throws(() => sdk.on("unknown", () => {}), TypeError);
    assert.throws(() => sdk.requestRemoval({}), TypeError);
    assert.throws(() => sdk.resolveRemoval(first), /pending/i);
    assert.throws(() => sdk.rejectRemoval(first, new Error("late")), /pending/i);
    assert.deepEqual(sdk.snapshot(), { activeListeners: 0, pendingRemovals: 0 });
    sdk.cleanup();
  });
});

test("snapshot is frozen and detached from subsequent fixture state", async () => {
  const sdk = createFakeSdkTeardown();
  const handle = sdk.on(event, () => {});
  const before = sdk.snapshot();
  assert.ok(Object.isFrozen(before));
  const removing = sdk.requestRemoval(handle);
  assert.deepEqual(before, { activeListeners: 1, pendingRemovals: 0 });
  sdk.resolveRemoval(handle);
  await removing;
  assert.deepEqual(before, { activeListeners: 1, pendingRemovals: 0 });
  assert.deepEqual(sdk.snapshot(), { activeListeners: 0, pendingRemovals: 0 });
  sdk.cleanup();
});
