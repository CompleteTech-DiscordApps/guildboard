import assert from "node:assert/strict";
import test from "node:test";
import { createTestIdSource, createTestSupport } from "../support/index.mjs";

class Lifecycle {
  registrations = [];

  after(callback) {
    this.registrations.push({ receiver: this, callback });
  }
}

test("inherited lifecycle hooks clean up only their own support's timers", () => {
  for (const firstIndex of [0, 1]) {
    const context = new Lifecycle();
    const supports = [
      createTestSupport(context, { clock: { initialTime: 1000 }, seed: 7, maxIssued: 2 }),
      createTestSupport(context, { initialTime: 2000, ids: { seed: 8, maxIssued: 2 } }),
    ];
    assert.deepEqual(
      supports.map(({ clock }) => clock.now()),
      [1000, 2000],
    );
    assert.deepEqual(
      supports.map(({ ids }) => ids.nextUuid()),
      [createTestIdSource({ seed: 7 }).nextUuid(), createTestIdSource({ seed: 8 }).nextUuid()],
    );
    assert.deepEqual(
      supports.map(({ ids }) => ids.remainingCount()),
      [1, 1],
    );
    assert.equal(context.registrations.length, 2);
    assert.ok(context.registrations.every(({ receiver }) => receiver === context));
    const events = [[], []];
    for (const [index, { clock }] of supports.entries()) {
      clock.setTimeout(() => events[index].push("timeout"), 5);
      clock.setInterval(() => events[index].push("interval"), 3);
      assert.equal(clock.pendingCount(), 2);
    }
    const otherIndex = 1 - firstIndex;
    const first = supports[firstIndex].clock;
    const other = supports[otherIndex].clock;
    context.registrations[firstIndex].callback();
    context.registrations[firstIndex].callback();
    assert.equal(first.pendingCount(), 0);
    assert.equal(other.pendingCount(), 2);
    assert.equal(first.advanceBy(6), 0);
    assert.equal(other.advanceBy(6), 3);
    assert.deepEqual(events[firstIndex], []);
    assert.deepEqual(events[otherIndex], ["interval", "timeout", "interval"]);
    assert.equal(other.pendingCount(), 1);
    context.registrations[otherIndex].callback();
    context.registrations[otherIndex].callback();
    assert.equal(other.pendingCount(), 0);
    assert.equal(other.advanceBy(6), 0);
    assert.deepEqual(events[otherIndex], ["interval", "timeout", "interval"]);
  }
});

test("invalid nested options never register a cleanup", () => {
  const context = new Lifecycle();
  for (const options of [
    { clock: { maxTimers: 0 } },
    { ids: { seed: "" } },
    { clock: { unexpected: true } },
    { ids: { unexpected: true } },
    { clock: {}, maxTimers: 1 },
    { ids: {}, seed: 1 },
  ]) {
    assert.throws(() => createTestSupport(context, options));
    assert.equal(context.registrations.length, 0);
  }
});

test("invalid explicit contexts do not execute caller-controlled accessors or proxy traps", () => {
  let calls = 0;
  const shadow = new Lifecycle();
  Object.defineProperty(shadow, "after", { value: 1 });
  const getter = new Lifecycle();
  Object.defineProperty(getter, "after", {
    get() {
      calls++;
      throw new Error("getter called");
    },
  });
  const target = new Lifecycle();
  const proxy = new Proxy(target, {
    get() {
      calls++;
      throw new Error("proxy get called");
    },
    getOwnPropertyDescriptor() {
      calls++;
      throw new Error("proxy descriptor called");
    },
    getPrototypeOf() {
      calls++;
      throw new Error("proxy prototype called");
    },
  });
  for (const context of [shadow, getter, proxy]) {
    assert.throws(() => createTestSupport(context, {}), TypeError);
  }
  assert.equal(calls, 0);
  for (const context of [shadow, getter, target]) {
    assert.equal(context.registrations.length, 0);
  }
});
