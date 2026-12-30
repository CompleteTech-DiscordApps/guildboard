import assert from "node:assert/strict";
import { test } from "node:test";
import { createActivityContextDriver } from "../support/activity-context.mjs";
import { createTestClock, createFakeEmbeddedSdk } from "../support/index.mjs";

function deferred() {
  let resolve;
  const promise = new Promise((success) => {
    resolve = success;
  });
  return { promise, resolve };
}

function setup(initialContext = { userId: "user-a", guildId: "guild-a", guildGeneration: 1 }) {
  const sdk = createFakeEmbeddedSdk();
  const clock = createTestClock();
  const driver = createActivityContextDriver({ sdk, clock, initialContext });
  const baseline = { listeners: 0, timers: clock.pendingCount() };
  return { sdk, clock, driver, baseline };
}

function assertClean(fixture) {
  assert.equal(fixture.driver.sdkListenerCount(), fixture.baseline.listeners);
  assert.equal(fixture.driver.listenerCount(), 0);
  assert.equal(fixture.clock.pendingCount(), fixture.baseline.timers);
}

test("sleep and resume keep a pending result bound to its original context", async () => {
  const fixture = setup();
  const result = deferred();
  const attempt = fixture.driver.start(() => result.promise);
  const pending = attempt.completion;

  assert.deepEqual(fixture.driver.attemptOwner(attempt.label), {
    userId: "user-a",
    guildId: "guild-a",
    guildGeneration: 1,
  });
  fixture.sdk.emit("disconnect", {});
  fixture.clock.advanceBy(30_000);
  fixture.sdk.emit("ready", {});
  result.resolve({ boardId: "board-a", value: "fresh" });
  await pending;

  assert.equal(fixture.driver.currentValue(), undefined);
  assert.deepEqual(fixture.driver.trace().map(({ state }) => state), ["started", "obsolete"]);
  assert.match(fixture.driver.trace()[0].attempt, /^attempt-[0-9]+$/);
  assert.doesNotMatch(JSON.stringify(fixture.driver.trace()), /user-a|guild-a/);
  fixture.driver.teardown();
  assertClean(fixture);
});

test("same user in a different guild invalidates the earlier guild generation attempt", async () => {
  const fixture = setup();
  const oldResult = deferred();
  const attempt = fixture.driver.start(() => oldResult.promise);
  const pending = attempt.completion;

  assert.deepEqual(fixture.driver.attemptOwner(attempt.label), {
    userId: "user-a",
    guildId: "guild-a",
    guildGeneration: 1,
  });
  fixture.driver.setContext({ userId: "user-a", guildId: "guild-b", guildGeneration: 2 });
  oldResult.resolve({ boardId: "shared-board", value: "old-guild" });
  await pending;

  assert.equal(fixture.driver.currentValue(), undefined);
  assert.deepEqual(fixture.driver.trace().map(({ state }) => state), ["started", "obsolete"]);
  fixture.driver.teardown();
  assertClean(fixture);
});

test("a different user on the same board cannot publish an obsolete result", async () => {
  const fixture = setup();
  const oldResult = deferred();
  const old = fixture.driver.start(() => oldResult.promise);
  const oldAttempt = old.completion;

  assert.deepEqual(fixture.driver.attemptOwner(old.label), {
    userId: "user-a",
    guildId: "guild-a",
    guildGeneration: 1,
  });
  fixture.driver.setContext({ userId: "user-b", guildId: "guild-a", guildGeneration: 2 });
  const current = fixture.driver.start(async () => ({ boardId: "board-shared", value: "current-user" }));
  assert.deepEqual(fixture.driver.attemptOwner(current.label), {
    userId: "user-b",
    guildId: "guild-a",
    guildGeneration: 2,
  });
  await current.completion;
  oldResult.resolve({ boardId: "board-shared", value: "previous-user" });
  await oldAttempt;

  assert.deepEqual(fixture.driver.currentValue(), {
    boardId: "board-shared",
    value: "current-user",
  });
  assert.equal(JSON.stringify(fixture.driver.trace()).includes("user-b"), false);
  fixture.driver.teardown();
  assertClean(fixture);
});

test("switching context cancels the old signal and ignores a late completion", async () => {
  const fixture = setup();
  const result = deferred();
  let signal;
  const pending = fixture.driver.start(({ signal: attemptSignal }) => {
    signal = attemptSignal;
    return result.promise;
  }).completion;

  fixture.driver.setContext({ userId: "user-b", guildId: "guild-b", guildGeneration: 2 });
  assert.equal(signal.aborted, true);
  result.resolve({ boardId: "board-a", value: "late" });
  await pending;

  assert.equal(fixture.driver.currentValue(), undefined);
  assert.equal(fixture.driver.pendingCount(), 0);
  fixture.driver.teardown();
  assertClean(fixture);
});

test("late completion after teardown cannot repopulate state or retain listeners and timers", async () => {
  const fixture = setup();
  const result = deferred();
  const pending = fixture.driver.start(() => result.promise, { timeoutMs: 5000 }).completion;

  fixture.driver.teardown();
  assertClean(fixture);
  result.resolve({ boardId: "board-a", value: "after-teardown" });
  await pending;

  assert.equal(fixture.driver.currentValue(), undefined);
  assertClean(fixture);
  assert.doesNotMatch(JSON.stringify(fixture.driver.trace()), /after-teardown/);
});
