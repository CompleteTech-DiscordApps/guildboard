import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createDiscordFixtures, createFakeDiscord } from "../support/discord.mjs";
import { createDiscordFaultSchedule } from "../support/discord-fault-schedule.mjs";

function setup(clock) {
  const fixture = createDiscordFixtures();
  const first = createFakeDiscord({ fixture, nowMs: () => clock.nowMs() });
  const second = createFakeDiscord({ fixture, nowMs: () => clock.nowMs() });
  first.issueCode("code-one", fixture.actors.editor.id, 20_000);
  second.issueCode("code-two", fixture.actors.viewer.id, 20_000);
  return { fixture, first, second };
}

const codeOf = (action) => {
  try {
    action();
  } catch (error) {
    assert.equal(typeof error?.code, "string");
    return error.code;
  }
  return undefined;
};

test("two fake authorities share a clock and record rate limit, outage, and recovery", () => {
  const clock = createTestClock({ initialTime: 1_000 });
  const { fixture, first, second } = setup(clock);
  const schedule = createDiscordFaultSchedule({
    clock,
    transitions: [
      { authority: first, atMs: 5, fault: "rate_limit" },
      { authority: first, atMs: 10, fault: "unavailable" },
      { authority: first, atMs: 15, fault: null },
    ],
  });

  clock.advanceBy(5);
  assert.equal(codeOf(() => schedule.run(first, "exchangeCode", "code-one")), "RATE_LIMITED");
  assert.equal(schedule.run(second, "exchangeCode", "code-two").startsWith("fake-session-"), true);
  clock.advanceBy(5);
  assert.equal(codeOf(() => schedule.run(first, "lookupMember", "fake", fixture.guilds.subject)), "DEPENDENCY_UNAVAILABLE");
  clock.advanceBy(5);
  const session = schedule.run(first, "exchangeCode", "code-one");
  assert.equal(schedule.run(first, "lookupMember", session, fixture.guilds.subject).role, "editor");

  assert.deepEqual(schedule.events(), [
    { type: "fault", authority: 0, atMs: 5, fault: "rate_limit" },
    { type: "operation", authority: 0, operation: "exchangeCode", atMs: 5, outcome: "error", code: "RATE_LIMITED" },
    { type: "operation", authority: 1, operation: "exchangeCode", atMs: 5, outcome: "ok" },
    { type: "fault", authority: 0, atMs: 10, fault: "unavailable" },
    { type: "operation", authority: 0, operation: "lookupMember", atMs: 10, outcome: "error", code: "DEPENDENCY_UNAVAILABLE" },
    { type: "fault", authority: 0, atMs: 15, fault: null },
    { type: "operation", authority: 0, operation: "exchangeCode", atMs: 15, outcome: "ok" },
    { type: "operation", authority: 0, operation: "lookupMember", atMs: 15, outcome: "ok" },
  ]);
});

test("equal-time transitions keep script order and cancellation owns only its timers", () => {
  const clock = createTestClock();
  const { first, second } = setup(clock);
  const external = clock.setTimeout(() => {}, 100);
  const schedule = createDiscordFaultSchedule({
    clock,
    transitions: [
      { authority: first, atMs: 10, fault: "unavailable" },
      { authority: second, atMs: 10, fault: "rate_limit" },
      { authority: first, atMs: 20, fault: null },
    ],
  });

  clock.advanceBy(10);
  assert.equal(codeOf(() => schedule.run(first, "exchangeCode", "code-one")), "DEPENDENCY_UNAVAILABLE");
  assert.equal(codeOf(() => schedule.run(second, "exchangeCode", "code-two")), "RATE_LIMITED");
  assert.equal(schedule.cancel(), 1);
  assert.equal(clock.pendingCount(), 1);
  clock.clearTimeout(external);
  assert.equal(clock.pendingCount(), 0);
  clock.advanceBy(10);
  assert.equal(codeOf(() => schedule.run(first, "exchangeCode", "code-one")), "DEPENDENCY_UNAVAILABLE");
});

test("invalid final transition registers no callbacks", () => {
  const clock = createTestClock();
  const { first, second } = setup(clock);
  clock.setTimeout(() => {}, 50);
  const before = clock.pendingCount();

  assert.throws(
    () => createDiscordFaultSchedule({
      clock,
      transitions: [
        { authority: first, atMs: 10, fault: "unavailable" },
        { authority: second, atMs: -1, fault: null },
      ],
    }),
    { name: "TypeError" },
  );
  assert.equal(clock.pendingCount(), before);
  assert.equal(first.callLog().length, 0);
  assert.equal(second.callLog().length, 0);
});
