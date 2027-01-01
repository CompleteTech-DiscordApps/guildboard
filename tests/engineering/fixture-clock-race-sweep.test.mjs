import assert from "node:assert/strict";
import { test } from "node:test";
import { createFixtureClockRaceSweep } from "../support/fixture-clock-race-sweep.mjs";

const actions = (onFirst, onSecond) => [
  { name: "first", setup: onFirst },
  { name: "second", setup: onSecond },
];

 test("rebuilds each registration order and reports the first divergent schedules", async () => {
  const builds = [];
  const result = await createFixtureClockRaceSweep({
    actions: actions(({ clock, state }) => {
      state.handle = clock.setTimeout(() => state.events.push("first"), 5);
    }, ({ clock, state }) => {
      clock.setTimeout(() => state.events.push("second"), 5);
    }),
    deadlineMs: 5,
    capture: ({ state }) => [...state.events],
    onFixture: ({ order }) => builds.push([...order]),
  });

  assert.deepEqual(builds, [["first", "second"], ["second", "first"]]);
  assert.equal(result.equivalent, false);
  assert.deepEqual(result.firstDivergence, {
    left: { schedule: 0, order: ["first", "second"], observation: ["first", "second"] },
    right: { schedule: 1, order: ["second", "first"], observation: ["second", "first"] },
  });
  assert.deepEqual(result.schedules.map(({ fired, pending }) => [fired, pending]), [[2, 0], [2, 0]]);
});

test("preserves same-run timer ordering, cancellation, nested zero delay, and promise continuation", async () => {
  const result = await createFixtureClockRaceSweep({
    actions: [
      { name: "expiry", setup: ({ clock, state }) => {
        state.expiry = clock.setTimeout(() => state.events.push("expired"), 4);
      } },
      { name: "cancel", setup: ({ clock, state }) => {
        clock.setTimeout(() => {
          clock.clearTimeout(state.expiry);
          state.events.push("cancelled");
          clock.setTimeout(() => state.events.push("nested"), 0);
          Promise.resolve().then(() => state.events.push("promise"));
        }, 4);
      } },
    ],
    deadlineMs: 4,
    capture: ({ state }) => [...state.events],
  });
  assert.deepEqual(result.schedules.map(({ observation }) => observation), [
    ["expired", "cancelled", "promise", "nested"],
    ["cancelled", "promise", "nested"],
  ]);
});

test("returns equivalent observations and repeatable orders for equal results", async () => {
  const result = await createFixtureClockRaceSweep({
    actions: actions(({ clock, state }) => clock.setTimeout(() => state.events.push("same"), 2),
      ({ clock, state }) => clock.setTimeout(() => state.events.push("same"), 2)),
    deadlineMs: 2,
    capture: ({ state }) => state.events.length,
  });
  assert.equal(result.equivalent, true);
  assert.equal(result.firstDivergence, undefined);
  assert.deepEqual(result.schedules.map(({ order }) => order), [["first", "second"], ["second", "first"]]);
});

test("captures setup failures and always cleans only the current fresh fixture", async () => {
  const cleaned = [];
  const states = [];
  const result = await createFixtureClockRaceSweep({
    actions: actions(({ state }) => { states.push(state); state.events.push("setup"); }, () => { throw new Error("setup failed"); }),
    deadlineMs: 0,
    capture: () => assert.fail("capture must not run after setup failure"),
    cleanup: ({ order, clock, state }) => {
      cleaned.push({ order: [...order], events: [...state.events], pending: clock.clearAll() });
    },
  });
  assert.equal(result.schedules.length, 2);
  assert.deepEqual(result.schedules.map(({ error }) => error), [
    { name: "Error", message: "setup failed", action: "second" },
    { name: "Error", message: "setup failed", action: "second" },
  ]);
  assert.equal(cleaned.length, 2);
  assert.notEqual(states[0], states[1]);
  assert.deepEqual(cleaned.map(({ events }) => events), [["setup"], []]);
});

test("rejects exhausted permutation budgets before invoking setup", async () => {
  let calls = 0;
  await assert.rejects(createFixtureClockRaceSweep({
    actions: ["a", "b", "c"].map((name) => ({ name, setup: () => { calls += 1; } })),
    deadlineMs: 1,
    capture: () => null,
    maxSchedules: 5,
  }), { name: "RangeError", message: "Permutation budget exceeded" });
  assert.equal(calls, 0);
});

test("validates inputs before fixture side effects", async () => {
  let calls = 0;
  await assert.rejects(createFixtureClockRaceSweep({
    actions: [{ name: "duplicate", setup: () => { calls += 1; } }, { name: "duplicate", setup: () => {} }],
    deadlineMs: 1,
    capture: () => null,
  }), { name: "TypeError", message: "Invalid race sweep options" });
  assert.equal(calls, 0);
});

test("snapshots observations before cleanup and records cleanup failures", async () => {
  const result = await createFixtureClockRaceSweep({
    actions: actions(({ state }) => state.events.push("ready"), ({ state }) => state.events.push("ready")),
    deadlineMs: 0,
    capture: ({ state }) => [...state.events],
    cleanup: ({ state }) => {
      state.events.push("cleaned");
      throw new Error("cleanup failed");
    },
  });
  assert.deepEqual(result.schedules.map(({ observation }) => observation), [["ready", "ready"], ["ready", "ready"]]);
  assert.deepEqual(result.schedules.map(({ cleanupError }) => cleanupError.message), ["cleanup failed", "cleanup failed"]);
  assert.equal(result.equivalent, true);
});
