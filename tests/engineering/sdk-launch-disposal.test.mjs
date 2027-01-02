import assert from "node:assert/strict";
import test from "node:test";
import { createSdkLaunchDisposal } from "../support/sdk-launch-disposal.mjs";

function createConsumer({ leak = false, failMount = false } = {}) {
  const mounts = [];
  const disposals = [];
  const effects = [];
  const fixture = createSdkLaunchDisposal({
    mount(instance) {
      mounts.push(instance.id);
      if (failMount) throw new Error("mount failed");
      const remove = [
        instance.sdk.on(
          "ready",
          instance.observe("ready", () => effects.push([instance.id, "ready"])),
        ),
        instance.sdk.on(
          "viewport",
          instance.observe("viewport", (value) => effects.push([instance.id, "viewport", value.x])),
        ),
      ];
      if (!leak) instance.removeListeners = () => remove.forEach((unsubscribe) => unsubscribe());
    },
    dispose(instance) {
      disposals.push(instance.id);
      instance.removeListeners?.();
    },
  });
  return { fixture, mounts, disposals, effects };
}

test("repeated mount and teardown keep instance identities separate", () => {
  const consumer = createConsumer();
  const first = consumer.fixture.mount();
  first.defer("ready", () => first.sdk.emit("ready", {}));
  consumer.fixture.release(first, "ready");
  assert.equal(consumer.fixture.dispose(first), true);
  assert.equal(consumer.fixture.dispose(first), false);
  const second = consumer.fixture.mount();
  second.defer("ready", () => second.sdk.emit("ready", {}));
  consumer.fixture.release(second, "ready");
  consumer.fixture.dispose(second);
  assert.deepEqual(consumer.mounts, [1, 2]);
  assert.deepEqual(consumer.disposals, [1, 2]);
  assert.deepEqual(consumer.effects, [
    [1, "ready"],
    [2, "ready"],
  ]);
  assert.deepEqual(consumer.fixture.history(), [
    { instanceId: 1, effect: "ready", stale: false },
    { instanceId: 2, effect: "ready", stale: false },
  ]);
});

test("pending authorization can be cancelled after ready and before completion", async () => {
  const consumer = createConsumer();
  const instance = consumer.fixture.mount();
  let completed = false;
  instance.defer("ready", () => instance.sdk.emit("ready", {}));
  instance.defer(
    "authorization",
    instance.observe("authorization", () => {
      completed = true;
    }),
  );
  consumer.fixture.release(instance, "ready");
  assert.equal(consumer.fixture.pendingCount(instance), 1);
  assert.equal(consumer.fixture.cancel(instance, "authorization"), 1);
  assert.equal(consumer.fixture.pendingCount(instance), 0);
  assert.equal(await consumer.fixture.release(instance, "authorization"), undefined);
  assert.equal(completed, false);
  assert.deepEqual(
    consumer.fixture.history().map(({ effect }) => effect),
    ["ready"],
  );
});

test("mount failure disposes the partial instance and leaves the host reusable", () => {
  const mounts = [];
  const disposals = [];
  let shouldFail = true;
  const fixture = createSdkLaunchDisposal({
    mount(instance) {
      mounts.push(instance.id);
      if (shouldFail) throw new Error("mount failed");
    },
    dispose(instance) {
      disposals.push(instance.id);
    },
  });
  assert.throws(() => fixture.mount(), /mount failed/);
  shouldFail = false;
  const second = fixture.mount();
  assert.equal(second.id, 2);
  assert.deepEqual(mounts, [1, 2]);
  assert.deepEqual(disposals, [1]);
  fixture.close();
  assert.deepEqual(disposals, [1, 2]);
});

test("close disposes every instance and clears pending work when a disposal throws", () => {
  const disposals = [];
  const fixture = createSdkLaunchDisposal({
    mount(instance) {
      instance.defer("authorization", () => {});
    },
    dispose(instance) {
      disposals.push(instance.id);
      if (instance.id === 1) throw new Error("first disposal failed");
    },
  });
  const first = fixture.mount();
  const second = fixture.mount();

  assert.throws(
    () => fixture.close(),
    (error) =>
      error instanceof AggregateError &&
      error.errors.length === 1 &&
      error.errors[0].message === "first disposal failed",
  );
  assert.deepEqual(disposals, [1, 2]);
  assert.equal(fixture.pendingCount(first), 0);
  assert.equal(fixture.pendingCount(second), 0);
  assert.equal(fixture.release(first, "authorization"), undefined);
  assert.equal(fixture.release(second, "authorization"), undefined);
  assert.doesNotThrow(() => fixture.close());
});

test("authorization success released after disposal stays attributed to its origin", async () => {
  const consumer = createConsumer();
  const outcomes = [];
  const first = consumer.fixture.mount();
  first.sdk.queueAuthorization({ status: "grant", code: "synthetic-code" });
  first.defer("authorization", async () => {
    const result = await first.sdk.authorize();
    first.observe("authorization", (value) => outcomes.push([first.id, value.status]))(result);
  });
  consumer.fixture.dispose(first);
  const second = consumer.fixture.mount();
  await consumer.fixture.release(first, "authorization");
  assert.deepEqual(outcomes, [[1, "grant"]]);
  assert.deepEqual(consumer.fixture.history(), [
    { instanceId: 1, effect: "authorization", stale: true },
  ]);
  consumer.fixture.dispose(second);
});

test("two simultaneous hosts have isolated SDKs, work queues and histories", async () => {
  const left = createConsumer();
  const right = createConsumer();
  const a = left.fixture.mount();
  const b = right.fixture.mount();
  a.defer("ready", () => a.sdk.emit("ready", {}));
  b.defer("viewport", () => b.sdk.emit("viewport", { x: 7 }));
  left.fixture.release(a, "ready");
  assert.equal(right.fixture.pendingCount(b), 1);
  await right.fixture.release(b, "viewport");
  assert.deepEqual(left.effects, [[a.id, "ready"]]);
  assert.deepEqual(right.effects, [[b.id, "viewport", 7]]);
  assert.deepEqual(
    left.fixture.history().map(({ effect }) => effect),
    ["ready"],
  );
  assert.deepEqual(
    right.fixture.history().map(({ effect }) => effect),
    ["viewport"],
  );
});

test("leaky consumer observer reports stale ready and viewport callbacks after remount", () => {
  const consumer = createConsumer({ leak: true });
  const first = consumer.fixture.mount();
  const second = consumer.fixture.mount();
  first.sdk.emit("ready", {});
  first.sdk.emit("viewport", { x: 99, content: "not retained" });
  second.sdk.emit("ready", {});
  assert.deepEqual(consumer.effects, [
    [1, "ready"],
    [1, "viewport", 99],
    [2, "ready"],
  ]);
  assert.deepEqual(consumer.fixture.history(), [
    { instanceId: 1, effect: "ready", stale: true },
    { instanceId: 1, effect: "viewport", stale: true },
    { instanceId: 2, effect: "ready", stale: false },
  ]);
});

test("effect history is bounded, content free and returned as a copy", () => {
  const fixture = createSdkLaunchDisposal({
    mount(current) {
      current.sdk.on(
        "viewport",
        current.observe("viewport", () => {}),
      );
    },
    dispose() {},
    historyLimit: 2,
  });
  const current = fixture.mount();
  for (let x = 0; x < 3; x++) current.sdk.emit("viewport", { x, text: "private board text" });
  const retained = fixture.history();
  assert.deepEqual(retained, [
    { instanceId: 1, effect: "viewport", stale: false },
    { instanceId: 1, effect: "viewport", stale: false },
  ]);
  retained[0].effect = "changed";
  assert.equal(fixture.history()[0].effect, "viewport");
});
