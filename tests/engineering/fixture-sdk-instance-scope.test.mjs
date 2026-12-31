import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createDiscordFixtures } from "../support/discord.mjs";
import { createFixtureSdkInstanceScope } from "../support/fixture-sdk-instance-scope.mjs";

const boardScope = (fixture, name = "subject") => ({
  guildId: fixture.boards[name].guildId,
  boardId: fixture.boards[name].id,
});

test("simultaneous instances share a synthetic board with independent lifecycle, inbox and clock subscriptions", async () => {
  const fixture = createDiscordFixtures();
  const clock = createTestClock();
  const scope = createFixtureSdkInstanceScope({ fixture });
  const target = boardScope(fixture);
  const first = scope.start({ id: "frame-a", label: "Board", ...target, clock });
  const second = scope.start({ id: "frame-b", label: "Board", ...target, clock });

  assert.equal(scope.snapshot(first).lifecycle, "starting");
  assert.equal(scope.snapshot(second).lifecycle, "starting");
  scope.ready(first, { frame: "a" });
  scope.ready(second, { frame: "b" });
  scope.enqueue(first, "board-event", { value: "first" });
  scope.enqueue(second, "board-event", { value: "second" });
  assert.deepEqual(scope.snapshot(first).localEventNumber, 1);
  assert.deepEqual(scope.snapshot(second).localEventNumber, 1);
  await clock.advanceByAsync(25);
  assert.equal(scope.snapshot(first).clockTicks, 2);
  assert.equal(scope.snapshot(second).clockTicks, 2);
  assert.equal(scope.snapshot(first).queuedEntries, 1);
  assert.equal(scope.snapshot(second).queuedEntries, 1);

  scope.dispose(first);
  assert.equal(scope.snapshot(second).lifecycle, "ready");
  assert.equal(scope.snapshot(second).clockTicks, 2);
  scope.disposeAll();
  clock.clearAll();
});

test("consumer switches instances and detached transcript preserves instance delivery identity", () => {
  const fixture = createDiscordFixtures();
  const scope = createFixtureSdkInstanceScope({ fixture });
  const target = boardScope(fixture);
  const first = scope.start({ id: "one", label: "shared", ...target });
  const second = scope.start({ id: "two", label: "shared", ...target });
  scope.ready(first);
  scope.ready(second);
  scope.enqueue(first, "message", { body: "A" });
  scope.enqueue(second, "message", { body: "B" });

  scope.select(first);
  const fromFirst = scope.drainSelected();
  scope.select(second);
  const fromSecond = scope.drainSelected();
  const detached = scope.transcript();
  assert.deepEqual(
    fromFirst.map(({ label, localEventNumber, payload }) => [
      label,
      localEventNumber,
      payload.body,
    ]),
    [["shared", 1, "A"]],
  );
  assert.deepEqual(
    fromSecond.map(({ label, localEventNumber, payload }) => [
      label,
      localEventNumber,
      payload.body,
    ]),
    [["shared", 1, "B"]],
  );
  assert.deepEqual(detached, [...fromFirst, ...fromSecond]);
  assert.notEqual(detached[0].instanceId, detached[1].instanceId);
  fromFirst[0].payload.body = "mutated by consumer";
  assert.equal(scope.transcript()[0].payload.body, "A");
  detached[0].payload.body = "mutated outside";
  assert.equal(scope.transcript()[0].payload.body, "A");
  assert.equal(scope.snapshot(first).queuedEntries, 0);
  assert.equal(scope.snapshot(second).queuedEntries, 0);
  scope.disposeAll();
});

test("closing a frame before queued delivery discards only that frame and permits idempotent disposal", () => {
  const fixture = createDiscordFixtures();
  const scope = createFixtureSdkInstanceScope({ fixture });
  const target = boardScope(fixture);
  const closing = scope.start({ id: "closing", label: "same", ...target });
  const open = scope.start({ id: "open", label: "same", ...target });
  scope.ready(closing);
  scope.ready(open);
  scope.enqueue(closing, "message", { body: "not delivered" });
  scope.enqueue(open, "message", { body: "delivered" });
  scope.select(closing);
  scope.dispose(closing);
  scope.dispose(closing);
  assert.deepEqual(scope.drainSelected(), []);
  scope.select(open);
  assert.equal(scope.drainSelected()[0].payload.body, "delivered");
  assert.deepEqual(
    scope.transcript().map((entry) => entry.payload.body),
    ["delivered"],
  );
  scope.disposeAll();
});

test("replacement under the same visible label has a fresh identity and cannot inherit events", () => {
  const fixture = createDiscordFixtures();
  const scope = createFixtureSdkInstanceScope({ fixture });
  const target = boardScope(fixture);
  const oldFrame = scope.start({ id: "old", label: "visible", ...target });
  scope.ready(oldFrame);
  scope.enqueue(oldFrame, "message", { body: "old" });
  scope.dispose(oldFrame);
  const replacement = scope.start({ id: "replacement", label: "visible", ...target });
  scope.ready(replacement);
  scope.enqueue(replacement, "message", { body: "new" });
  scope.select(replacement);
  const delivered = scope.drainSelected();
  assert.equal(scope.snapshot(oldFrame).lifecycle, "closed");
  assert.equal(scope.snapshot(replacement).lifecycle, "ready");
  assert.notEqual(scope.snapshot(oldFrame).id, scope.snapshot(replacement).id);
  assert.deepEqual(
    delivered.map((entry) => entry.payload.body),
    ["new"],
  );
  scope.disposeAll();
});

test("foreign guild keeps colliding board selectors isolated by guild scope", () => {
  const fixture = createDiscordFixtures();
  const scope = createFixtureSdkInstanceScope({ fixture });
  const subject = scope.start({
    id: "subject",
    label: "collision",
    ...boardScope(fixture, "subject"),
  });
  const foreign = scope.start({
    id: "foreign",
    label: "collision",
    ...boardScope(fixture, "foreign"),
  });
  scope.ready(subject);
  scope.ready(foreign);
  scope.enqueue(subject, "message", { body: "subject" });
  scope.enqueue(foreign, "message", { body: "foreign" });
  scope.select(foreign);
  assert.equal(scope.drainSelected()[0].guildId, fixture.guilds.foreign);
  scope.select(subject);
  assert.equal(scope.drainSelected()[0].guildId, fixture.guilds.subject);
  assert.throws(
    () =>
      scope.start({ id: "bad", label: "bad", guildId: fixture.guilds.foreign, boardId: "missing" }),
    /Unknown fixture board scope/,
  );
  scope.disposeAll();
});

test("inbox is bounded, rejected enqueue has no side effect, and scope disposal is idempotent", () => {
  const fixture = createDiscordFixtures();
  const scope = createFixtureSdkInstanceScope({ fixture, maxQueuedEntries: 2 });
  const handle = scope.start({ id: "bounded", label: "bounded", ...boardScope(fixture) });
  scope.ready(handle);
  scope.enqueue(handle, "one", { n: 1 });
  scope.enqueue(handle, "two", { n: 2 });
  const before = scope.snapshot(handle);
  assert.throws(() => scope.enqueue(handle, "three", { n: 3 }), /capacity exceeded/);
  assert.deepEqual(scope.snapshot(handle), before);
  scope.disposeAll();
  scope.disposeAll();
  assert.throws(() => scope.snapshot(handle), /scope is disposed/);
});
