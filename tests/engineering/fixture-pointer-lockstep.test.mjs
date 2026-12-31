import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createFixturePointerLockstep } from "../support/fixture-pointer-lockstep.mjs";
import { createGestureObserver } from "../../research-fixtures/canvas/gesture-observer.mjs";

const rect = (x = 0) => ({ id: "rectangle", type: "rectangle", x, y: 1, width: 20, height: 30 });

function makeConsumer(id) {
  const observer = createGestureObserver([rect()]);
  const events = [];
  const activePointers = new Set();
  return {
    events,
    observer,
    consumer: {
      id,
      dispatch(event) {
        events.push(event);
        if (event.action === "down") {
          if (activePointers.size === 0) observer.beginGesture(`${id}-${event.pointerId}-${event.at}`);
          activePointers.add(event.pointerId);
        }
        if (event.action === "move") observer.observe([rect(event.x ?? 0)]);
        if ((event.action === "up" && event.buttons === 0) || event.action === "cancel") {
          activePointers.delete(event.pointerId);
          if (activePointers.size === 0) observer.endGesture(event.action === "cancel" ? "cancelled" : "completed");
        }
      },
    },
  };
}

function setup(maxEntries = 256) {
  const clock = createTestClock({ initialTime: 1000 });
  const first = makeConsumer("first");
  const second = makeConsumer("second");
  const driver = createFixturePointerLockstep({ clock, consumers: [first.consumer, second.consumer], maxEntries });
  return { clock, first, second, driver };
}

test("same touch and pen trace reaches independent consumers in shared clock order", () => {
  const { first, second, driver, clock } = setup();
  const trace = [
    { at: 1001, action: "down", pointerId: 4, targetId: "canvas-a", pointerType: "touch", button: 0, buttons: 1 },
    { at: 1002, action: "down", pointerId: 9, targetId: "canvas-b", pointerType: "pen", button: 0, buttons: 1 },
    { at: 1003, action: "move", pointerId: 9, targetId: "canvas-b", pointerType: "pen", button: -1, buttons: 1, x: 7 },
    { at: 1004, action: "up", pointerId: 4, targetId: "canvas-a", pointerType: "touch", button: 0, buttons: 0 },
    { at: 1005, action: "up", pointerId: 9, targetId: "canvas-b", pointerType: "pen", button: 0, buttons: 0 },
  ];
  assert.deepEqual(driver.replay(trace), { delivered: 5, now: 1005 });
  assert.deepEqual(first.events, second.events);
  assert.equal(clock.nowMs(), 1005);
  assert.deepEqual(driver.transcript().entries.map(({ consumerId, pointerId, action }) => [consumerId, pointerId, action]), [
    ["first", 4, "down"], ["second", 4, "down"], ["first", 9, "down"], ["second", 9, "down"],
    ["first", 9, "move"], ["second", 9, "move"], ["first", 4, "up"], ["second", 4, "up"],
    ["first", 9, "up"], ["second", 9, "up"],
  ]);
  assert.equal(first.observer.read().entries.filter((entry) => entry.type === "callback").length, 1);
  driver.teardown();
});

test("pointer numbers can be reused only after all buttons are released", () => {
  const { first, driver } = setup();
  const start = (at) => ({ at, action: "down", pointerId: 3, targetId: "surface", pointerType: "touch", button: 0, buttons: 1 });
  const end = (at) => ({ at, action: "up", pointerId: 3, targetId: "surface", pointerType: "touch", button: 0, buttons: 0 });
  driver.replay([start(1001), end(1002), start(1003), end(1004)]);
  assert.deepEqual(first.events.map((event) => event.action), ["down", "up", "down", "up"]);
  driver.teardown();
});

test("pen button transitions retain a contact until its final button is released", () => {
  const { driver, first } = setup();
  driver.replay([
    { at: 1001, action: "down", pointerId: 5, targetId: "canvas", pointerType: "pen", button: 0, buttons: 1 },
    { at: 1002, action: "down", pointerId: 5, targetId: "canvas", pointerType: "pen", button: 2, buttons: 3 },
    { at: 1003, action: "up", pointerId: 5, targetId: "canvas", pointerType: "pen", button: 0, buttons: 2 },
  ]);
  assert.deepEqual(driver.active(), [{ pointerId: 5, pointerType: "pen", buttons: 2, targetId: "canvas" }]);
  driver.replay([{ at: 1004, action: "up", pointerId: 5, targetId: "canvas", pointerType: "pen", button: 2, buttons: 0 }]);
  assert.deepEqual(first.events.map(({ button, buttons }) => [button, buttons]), [[0, 1], [2, 3], [0, 2], [2, 0]]);
  assert.deepEqual(driver.active(), []);
  driver.teardown();
});

test("invalid later transitions are rejected before any consumer callback or clock step", () => {
  const { first, second, driver, clock } = setup();
  assert.throws(() => driver.replay([
    { at: 1001, action: "down", pointerId: 2, targetId: "surface", pointerType: "pen", button: 0, buttons: 1 },
    { at: 1002, action: "up", pointerId: 2, targetId: "surface", pointerType: "pen", button: 2, buttons: 0 },
  ]), /button up without matching down/);
  assert.deepEqual(first.events, []);
  assert.deepEqual(second.events, []);
  assert.equal(clock.nowMs(), 1000);
  assert.deepEqual(driver.transcript().entries, []);
});

test("leaving consumer stops its deliveries and teardown cancels remaining contacts", () => {
  const { first, second, driver } = setup();
  const dispatchFirst = first.consumer.dispatch;
  first.consumer.dispatch = (event) => {
    dispatchFirst(event);
    if (event.action === "down") assert.equal(driver.leave("second"), true);
  };
  driver.replay([
    { at: 1001, action: "down", pointerId: 7, targetId: "board", pointerType: "pen", button: 0, buttons: 1 },
    { at: 1002, action: "move", pointerId: 7, targetId: "board", pointerType: "pen", button: -1, buttons: 1, x: 8 },
  ]);
  driver.teardown();
  driver.teardown();
  assert.deepEqual(first.events.map(({ action }) => action), ["down", "move", "cancel"]);
  assert.deepEqual(second.events.map(({ action }) => action), ["down"]);
  assert.deepEqual(driver.active(), []);
});

test("fresh instances replay deterministically and transcript overflow is explicit", () => {
  const trace = [
    { at: 1001, action: "down", pointerId: 1, targetId: "canvas", pointerType: "touch", button: 0, buttons: 1 },
    { at: 1002, action: "up", pointerId: 1, targetId: "canvas", pointerType: "touch", button: 0, buttons: 0 },
  ];
  const one = setup(2);
  const two = setup(2);
  one.driver.replay(trace);
  two.driver.replay(trace);
  assert.deepEqual(one.driver.transcript(), two.driver.transcript());
  assert.equal(one.driver.transcript().entries.length, 2);
  assert.equal(one.driver.transcript().overflow, true);
  assert.deepEqual(one.first.events, two.first.events);
  one.driver.teardown();
  two.driver.teardown();
});
