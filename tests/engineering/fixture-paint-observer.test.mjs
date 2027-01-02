import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createFixturePaintObserver } from "../support/fixture-paint-observer.mjs";

test("type subscriptions deliver only at explicit delivery times and late buffered subscriptions replay history", async () => {
  const clock = createTestClock({ initialTime: 0 });
  const observer = createFixturePaintObserver(clock);
  const marks = [];
  const paints = [];
  observer.subscribe("mark", (entries) => marks.push(...entries));
  observer.subscribe("paint", (entries) => paints.push(...entries));
  observer.mark("navigationStart", 10, 25);
  observer.paint("first-contentful-paint", 18, 40);

  await clock.advanceByAsync(24);
  assert.equal(marks.length, 0);
  await clock.advanceByAsync(1);
  assert.deepEqual(marks.map(({ name }) => name), ["navigationStart"]);
  assert.deepEqual(paints, []);

  const buffered = [];
  observer.subscribe("mark", (entries) => buffered.push(...entries), { buffered: true });
  await clock.advanceByAsync(0);
  assert.deepEqual(buffered.map(({ name }) => name), ["navigationStart"]);
  await clock.advanceByAsync(15);
  assert.deepEqual(paints.map(({ name }) => name), ["first-contentful-paint"]);
  observer.disconnect();
});

test("identical delivery timestamps preserve insertion order and drain removes queued records", async () => {
  const clock = createTestClock({ initialTime: 0 });
  const observer = createFixturePaintObserver(clock);
  const calls = [];
  const subscription = observer.subscribe("mark", (entries) => calls.push(entries));
  observer.mark("first", 4, 20);
  observer.mark("second", 5, 20);

  await clock.advanceByAsync(20);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].map(({ name, sequence }) => [name, sequence]), [["first", 1], ["second", 2]]);

  observer.mark("drain-me", 8, 25);
  clock.advanceBy(4);
  assert.equal(clock.runNext(), true);
  assert.deepEqual(subscription.takeRecords().map(({ name }) => name), ["drain-me"]);
  clock.runAll();
  assert.equal(calls.length, 1);
  observer.mark("source-drain", 9, 30);
  assert.deepEqual(observer.drain().map(({ name }) => name), ["source-drain"]);
  assert.equal(clock.pendingCount(), 0);
  observer.disconnect();
});

test("buffered subscriptions replay only retained entries whose delivery fired", async () => {
  const clock = createTestClock({ initialTime: 0 });
  const observer = createFixturePaintObserver(clock);
  const early = [];
  const late = [];
  observer.mark("future", 1, 50);
  observer.subscribe("mark", (entries) => early.push(...entries), { buffered: true });

  await clock.advanceByAsync(10);
  observer.subscribe("mark", (entries) => late.push(...entries), { buffered: true });
  await clock.advanceByAsync(39);
  assert.deepEqual(early, []);
  assert.deepEqual(late, []);
  await clock.advanceByAsync(1);
  assert.deepEqual(early.map(({ name }) => name), ["future"]);
  assert.deepEqual(late.map(({ name }) => name), ["future"]);
  await clock.advanceByAsync(0);
  assert.deepEqual(early.map(({ name }) => name), ["future"]);
  assert.deepEqual(late.map(({ name }) => name), ["future"]);

  observer.mark("drained", 2, 100);
  assert.deepEqual(observer.drain().map(({ name }) => name), ["drained"]);
  const afterDrain = [];
  observer.subscribe("mark", (entries) => afterDrain.push(...entries), { buffered: true });
  await clock.advanceByAsync(50);
  assert.deepEqual(afterDrain.map(({ name }) => name), ["future"]);
  observer.disconnect();
});

test("clearing retained history does not cancel pending callbacks and history stays bounded", async () => {
  const clock = createTestClock({ initialTime: 0 });
  const observer = createFixturePaintObserver(clock, { maxEntries: 2 });
  const received = [];
  observer.subscribe("paint", (entries) => received.push(...entries));
  observer.paint("one", 1, 10);
  observer.paint("two", 2, 10);
  observer.paint("three", 3, 10);
  assert.deepEqual(observer.getEntries().map(({ name }) => name), ["two", "three"]);
  assert.equal(observer.getDroppedCount(), 1);
  observer.clearEntries();
  assert.deepEqual(observer.getEntries(), []);

  await clock.advanceByAsync(10);
  assert.deepEqual(received.map(({ name }) => name), ["one", "two", "three"]);
  assert.equal(observer.getDroppedCount(), 1);
  observer.disconnect();
});

test("reentrant buffered subscription is deterministic and disconnection tears down instance-local timers", async () => {
  const firstClock = createTestClock({ initialTime: 0 });
  const secondClock = createTestClock({ initialTime: 0 });
  const first = createFixturePaintObserver(firstClock);
  const second = createFixturePaintObserver(secondClock);
  const events = [];
  let late;
  first.subscribe("mark", (entries) => {
    events.push(`initial:${entries[0].name}`);
    late = first.subscribe("mark", (buffered) => events.push(`late:${buffered[0].name}`), {
      buffered: true,
    });
  });
  second.mark("isolated", 1, 10);
  first.mark("ready", 2, 10);

  assert.equal(firstClock.pendingCount(), 1);
  assert.equal(secondClock.pendingCount(), 1);
  await firstClock.advanceByAsync(10);
  assert.deepEqual(events, ["initial:ready", "late:ready"]);
  assert.deepEqual(second.getEntries().map(({ name }) => name), ["isolated"]);
  assert.equal(secondClock.nowMs(), 0);

  first.disconnect();
  assert.equal(firstClock.pendingCount(), 0);
  assert.throws(() => first.mark("after-disconnect", 11, 11), /disconnected/);
  second.disconnect();
  assert.equal(secondClock.pendingCount(), 0);
  assert.equal(late.takeRecords().length, 0);
});

test("invalid entries and subscription configuration are rejected without changing retained records", () => {
  const clock = createTestClock({ initialTime: 0 });
  const observer = createFixturePaintObserver(clock);
  observer.mark("kept", 1, 2);
  const before = observer.getEntries();
  clock.advanceBy(3);
  assert.throws(() => observer.paint("", 1, 2), /name/);
  assert.throws(() => observer.mark("bad-time", -1, 2), /start time/);
  assert.throws(() => observer.mark("past", 1, 0), /past/);
  assert.throws(() => observer.subscribe("resource", () => {}), /Unsupported/);
  assert.throws(() => observer.subscribe("mark", () => {}, { buffered: "yes" }), /options/);
  assert.deepEqual(observer.getEntries(), before);
  observer.disconnect();
});
