import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock, createFakeEmbeddedSdk } from "../support/index.mjs";
import { createSdkSchedule } from "../support/sdk-schedule.mjs";

const events = ["ready", "viewport", "layout", "disconnect", "reconnect"];

function collect(sdk) {
  const received = [];
  for (const event of events) {
    sdk.on(event, (payload) => received.push({ event, payload }));
  }
  return received;
}

test("dispatches scheduled SDK events in offset and insertion order with scheduling-time payload snapshots", () => {
  const clock = createTestClock({ initialTime: 0 });
  const sdk = createFakeEmbeddedSdk();
  const received = collect(sdk);
  const schedule = createSdkSchedule({ sdk, clock });
  const payload = { nested: { values: ["before"] } };

  schedule.schedule([
    { at: 20, event: "viewport", payload: { index: 2 } },
    { at: 10, event: "ready", payload: { launch: true } },
    { at: 20, event: "layout", payload },
    { at: 20, event: "disconnect" },
    { at: 30, event: "reconnect", payload: { attempt: 1 } },
  ]);
  payload.nested.values[0] = "after";
  payload.nested.values.push("later");

  schedule.stepBy(9);
  assert.deepEqual(received, []);
  schedule.stepBy(1);
  assert.deepEqual(received, [{ event: "ready", payload: { launch: true } }]);
  schedule.stepBy(10);
  assert.deepEqual(received.slice(1), [
    { event: "viewport", payload: { index: 2 } },
    { event: "layout", payload: { nested: { values: ["before"] } } },
    { event: "disconnect", payload: undefined },
  ]);
  schedule.stepBy(10);
  assert.deepEqual(received.at(-1), { event: "reconnect", payload: { attempt: 1 } });
});

test("rejects malformed and oversized plans before registering a timer", () => {
  const clock = createTestClock({ initialTime: 0 });
  let registrations = 0;
  const observedClock = {
    setTimeout(...args) {
      registrations += 1;
      return clock.setTimeout(...args);
    },
    clearTimeout: (handle) => clock.clearTimeout(handle),
    advanceBy: (milliseconds) => clock.advanceBy(milliseconds),
  };
  const schedule = createSdkSchedule({
    sdk: createFakeEmbeddedSdk(),
    clock: observedClock,
    maxEvents: 2,
  });

  for (const plan of [
    null,
    [{ at: -1, event: "ready" }],
    [{ at: 0, event: "unknown" }],
    [{ at: 0, event: "ready", payload: () => "not cloneable" }],
    new Array(1),
    [
      { at: 0, event: "ready" },
      { at: 1, event: "layout" },
      { at: 2, event: "reconnect" },
    ],
    [{ at: 86_400_001, event: "ready" }],
  ]) {
    assert.throws(() => schedule.schedule(plan));
    assert.equal(registrations, 0);
  }
});

test("unwinds timers when installation fails partway through a schedule", () => {
  const baseClock = createTestClock({ initialTime: 0 });
  const installed = [];
  const canceled = [];
  const clock = {
    setTimeout(callback, delay) {
      if (installed.length === 1) throw new Error("injected timer failure");
      const handle = baseClock.setTimeout(callback, delay);
      installed.push(handle);
      return handle;
    },
    clearTimeout(handle) {
      canceled.push(handle);
      return baseClock.clearTimeout(handle);
    },
    advanceBy: (milliseconds) => baseClock.advanceBy(milliseconds),
  };
  const sdk = createFakeEmbeddedSdk();
  const received = collect(sdk);
  const schedule = createSdkSchedule({ sdk, clock });

  assert.throws(
    () =>
      schedule.schedule([
        { at: 5, event: "ready" },
        { at: 10, event: "viewport" },
      ]),
    /injected timer failure/,
  );
  assert.equal(installed.length, 1);
  assert.deepEqual(canceled, installed);
  baseClock.advanceBy(20);
  assert.deepEqual(received, []);
});

test("disposal during dispatch cancels remaining callbacks in that schedule", () => {
  const clock = createTestClock({ initialTime: 0 });
  const sdk = createFakeEmbeddedSdk();
  const received = [];
  const schedule = createSdkSchedule({ sdk, clock });
  sdk.on("ready", () => {
    received.push("ready");
    schedule.dispose();
  });
  sdk.on("viewport", () => received.push("viewport"));
  schedule.schedule([
    { at: 5, event: "ready" },
    { at: 5, event: "viewport" },
  ]);

  clock.advanceBy(5);
  assert.deepEqual(received, ["ready"]);
  assert.equal(clock.runAll(), 0);
  schedule.dispose();
});

test("simultaneous runs are isolated and disposing one preserves the other and unrelated timers", () => {
  const clock = createTestClock({ initialTime: 0 });
  const sdk = createFakeEmbeddedSdk();
  const received = [];
  sdk.on("ready", (payload) => received.push(["ready", payload.name]));
  sdk.on("layout", (payload) => received.push(["layout", payload.name]));
  const first = createSdkSchedule({ sdk, clock });
  const second = createSdkSchedule({ sdk, clock });
  let unrelated = 0;
  clock.setTimeout(() => unrelated++, 10);
  first.schedule([{ at: 10, event: "ready", payload: { name: "first" } }]);
  second.schedule([{ at: 10, event: "layout", payload: { name: "second" } }]);

  first.dispose();
  first.dispose();
  clock.advanceBy(10);

  assert.deepEqual(received, [["layout", "second"]]);
  assert.equal(unrelated, 1);
  second.dispose();
});

test("repeated schedules produce identical event traces", () => {
  function run() {
    const clock = createTestClock({ initialTime: 0 });
    const sdk = createFakeEmbeddedSdk();
    const received = collect(sdk);
    const schedule = createSdkSchedule({ sdk, clock });
    schedule.schedule([
      { at: 3, event: "ready", payload: { n: 1 } },
      { at: 3, event: "viewport", payload: { n: 2 } },
      { at: 7, event: "reconnect", payload: { n: 3 } },
    ]);
    schedule.stepBy(7);
    schedule.dispose();
    return received;
  }

  assert.deepEqual(run(), run());
});
