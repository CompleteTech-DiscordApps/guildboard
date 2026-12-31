import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeSdkSubscriptionDelay } from "../support/fixture-sdk-subscription-delay.mjs";

const event = "viewport";

test("teardown before registration settles unsubscribes the late subscription", async () => {
  const sdk = createFakeSdkSubscriptionDelay();
  const calls = [];
  let mounted = true;
  const registration = sdk.register(event, (payload) => {
    if (mounted) calls.push(payload.value);
  });
  let unsubscribe;
  registration.promise.then((subscription) => {
    unsubscribe = subscription.unsubscribe();
  });

  mounted = false;
  sdk.activate(registration.handle);
  sdk.emit(event, { value: "while-unmounting" });
  assert.deepEqual(calls, []);
  assert.deepEqual(sdk.activeRegistrations(), [registration.handle]);

  sdk.resolveRegistration(registration.handle);
  await registration.promise;
  await Promise.resolve();
  assert.deepEqual(sdk.pendingUnsubscriptions(), [registration.handle]);
  sdk.resolveUnsubscription(registration.handle);
  await unsubscribe;
  assert.deepEqual(sdk.activeRegistrations(), []);
  sdk.emit(event, { value: "after-unmount" });
  assert.deepEqual(calls, []);
});

test("failed unsubscribe remains observable and does not hide an active registration", async () => {
  const sdk = createFakeSdkSubscriptionDelay();
  const calls = [];
  const registration = sdk.register(event, (payload) => calls.push(payload.value));
  sdk.activate(registration.handle);
  sdk.resolveRegistration(registration.handle);
  const subscription = await registration.promise;
  const removing = subscription.unsubscribe();
  const failure = new Error("synthetic unsubscribe failure");
  sdk.rejectUnsubscription(registration.handle, failure);

  await assert.rejects(removing, (error) => error === failure);
  assert.deepEqual(sdk.activeRegistrations(), [registration.handle]);
  assert.deepEqual(sdk.failedUnsubscriptions(), [registration.handle]);
  sdk.emit(event, { value: "still-active" });
  assert.deepEqual(calls, ["still-active"]);
});

test("overlapping registrations with one callback remove only the stale handle", async () => {
  const sdk = createFakeSdkSubscriptionDelay();
  const calls = [];
  const listener = (payload) => calls.push(payload.value);

  const oldRegistration = sdk.register(event, listener);
  sdk.activate(oldRegistration.handle);
  sdk.resolveRegistration(oldRegistration.handle);
  const oldSubscription = await oldRegistration.promise;
  const staleDisposal = oldSubscription.unsubscribe();

  const newRegistration = sdk.register(event, listener);
  sdk.activate(newRegistration.handle);
  sdk.resolveRegistration(newRegistration.handle);
  const newSubscription = await newRegistration.promise;
  assert.notEqual(oldRegistration.handle, newRegistration.handle);
  assert.deepEqual(sdk.activeRegistrations(), [oldRegistration.handle, newRegistration.handle]);

  sdk.emit(event, { value: "overlap" });
  assert.deepEqual(calls, ["overlap", "overlap"]);
  sdk.resolveUnsubscription(oldRegistration.handle);
  await staleDisposal;
  assert.deepEqual(sdk.activeRegistrations(), [newRegistration.handle]);

  sdk.emit(event, { value: "successor-only" });
  assert.deepEqual(calls, ["overlap", "overlap", "successor-only"]);
  const successorDisposal = newSubscription.unsubscribe();
  sdk.resolveUnsubscription(newRegistration.handle);
  await successorDisposal;
  assert.deepEqual(sdk.activeRegistrations(), []);
});

test("instances isolate activation, delivery, and removal", async () => {
  const first = createFakeSdkSubscriptionDelay();
  const second = createFakeSdkSubscriptionDelay();
  const calls = [];
  const a = first.register(event, (payload) => calls.push(`first:${payload.value}`));
  const b = second.register(event, (payload) => calls.push(`second:${payload.value}`));

  first.activate(a.handle);
  second.activate(b.handle);
  first.resolveRegistration(a.handle);
  second.resolveRegistration(b.handle);
  const aSubscription = await a.promise;
  await b.promise;
  first.emit(event, { value: "one" });
  second.emit(event, { value: "two" });
  assert.deepEqual(calls, ["first:one", "second:two"]);

  const removing = aSubscription.unsubscribe();
  first.resolveUnsubscription(a.handle);
  await removing;
  assert.deepEqual(first.activeRegistrations(), []);
  assert.deepEqual(second.activeRegistrations(), [b.handle]);
  second.emit(event, { value: "still-two" });
  assert.deepEqual(calls, ["first:one", "second:two", "second:still-two"]);
});

test("invalid operations fail without changing registrations", () => {
  const sdk = createFakeSdkSubscriptionDelay();
  assert.throws(() => sdk.register("unknown", () => {}), TypeError);
  assert.throws(() => sdk.register(event, null), TypeError);
  assert.throws(() => sdk.activate({}), TypeError);
  assert.throws(() => sdk.resolveRegistration({}), TypeError);
  assert.throws(() => sdk.resolveUnsubscription({}), TypeError);
  assert.throws(() => sdk.rejectUnsubscription({}, new Error("no")), TypeError);
  assert.deepEqual(sdk.activeRegistrations(), []);
  assert.deepEqual(sdk.pendingUnsubscriptions(), []);
});

test("registration rejection settles only its own pending handle", async () => {
  const sdk = createFakeSdkSubscriptionDelay();
  const registration = sdk.register(event, () => {});
  const failure = new Error("synthetic registration failure");
  sdk.rejectRegistration(registration.handle, failure);

  await assert.rejects(registration.promise, (error) => error === failure);
  assert.deepEqual(sdk.activeRegistrations(), []);
  assert.throws(() => sdk.resolveRegistration(registration.handle), /already settled/);
});
