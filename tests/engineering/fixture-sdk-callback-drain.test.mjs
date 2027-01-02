import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createDiscordFixtures } from "../support/discord.mjs";
import { createFixtureSdkCallbackDrain } from "../support/fixture-sdk-callback-drain.mjs";

function setup(maxInFlight = 2) {
  const clock = createTestClock();
  const sdk = createFixtureSdkCallbackDrain({ clock, deadlineMs: 10, maxInFlight });
  const publications = [];
  const view = sdk.mount((value) => publications.push(value));
  return { sdk, clock, view, publications };
}

test("invalid inputs and idle disposal leave no listeners, work or timers", async () => {
  const clock = createTestClock();
  const options = { clock, deadlineMs: 10 };
  for (const invalid of [0, -1, 1.5, NaN, Infinity, "1"]) {
    assert.throws(
      () => createFixtureSdkCallbackDrain({ ...options, maxInFlight: invalid }),
      RangeError,
    );
    assert.throws(
      () => createFixtureSdkCallbackDrain({ ...options, deadlineMs: invalid }),
      RangeError,
    );
  }
  assert.throws(() => createFixtureSdkCallbackDrain({ ...options, maxInFlight: 4097 }), RangeError);
  assert.throws(
    () => createFixtureSdkCallbackDrain({ ...options, deadlineMs: 2 ** 31 }),
    RangeError,
  );
  assert.throws(() => createFixtureSdkCallbackDrain({ ...options, clock: {} }), TypeError);

  const sdk = createFixtureSdkCallbackDrain(options);
  assert.throws(() => sdk.mount(null), TypeError);
  const view = sdk.mount(() => {});
  assert.throws(() => view.on("missing", () => {}), TypeError);
  assert.throws(() => view.on("ready", null), TypeError);
  assert.equal(view.snapshot().listeners, 0);
  const done = view.dispose();
  assert.equal(view.dispose(), done);
  assert.equal((await done).state, "drained");
  assert.throws(() => view.on("ready", () => {}), /retired/);
  assert.equal(clock.pendingCount(), 0);
});

test("off stops delivery but disposal still cancels and waits for an already returned promise", async () => {
  const { sdk, clock, view, publications } = setup();
  const gate = Promise.withResolvers();
  const signals = [];
  const off = view.on("layout", (value, { signal, publish }) => {
    signals.push(signal);
    publish(value);
    return gate.promise;
  });
  sdk.emit("layout", "active");
  off();
  off();
  sdk.emit("layout", "unsubscribed");
  assert.deepEqual(publications, ["active"]);
  assert.equal(signals.length, 1);
  assert.equal(signals[0].aborted, false);
  const before = view.snapshot();
  assert.equal(before.listeners, 0);
  assert.equal(before.inFlight, 1);

  const done = view.dispose();
  assert.equal(signals[0].aborted, true);
  assert.equal(view.dispose(), done);
  let finished = false;
  done.then(() => {
    finished = true;
  });
  await clock.advanceByAsync(9);
  assert.equal(finished, false);
  assert.equal(clock.pendingCount(), 1);
  gate.resolve();
  assert.deepEqual(await done, {
    state: "drained",
    listeners: 0,
    inFlight: 0,
    fulfilled: 1,
    rejected: 0,
    refused: 0,
    abandoned: 0,
  });
  assert.equal(before.state, "active");
  assert.ok(Object.isFrozen(before));
  assert.equal(clock.pendingCount(), 0);
  assert.equal(view.dispose(), done);
});

test("nested delivery reserves capacity before invocation and never queues refused work", async () => {
  const { sdk, clock, view, publications } = setup();
  const outer = Promise.withResolvers();
  const inner = Promise.withResolvers();
  const calls = [];
  view.on("viewport", (name, { publish }) => {
    calls.push(name);
    if (name === "outer") {
      sdk.emit("viewport", "inner");
      return outer.promise;
    }
    if (name === "inner") {
      sdk.emit("viewport", "overflow");
      return inner.promise;
    }
    publish(name);
  });
  sdk.emit("viewport", "outer");
  assert.deepEqual(calls, ["outer", "inner"]);
  assert.equal(view.snapshot().inFlight, 2);
  assert.equal(view.snapshot().refused, 1);
  inner.resolve();
  await clock.advanceByAsync(0);
  sdk.emit("viewport", "available");
  assert.deepEqual(calls, ["outer", "inner", "available"]);
  assert.deepEqual(publications, ["available"]);
  assert.equal(view.snapshot().inFlight, 1);
  const done = view.dispose();
  outer.resolve();
  assert.equal((await done).fulfilled, 3);
  assert.equal(clock.pendingCount(), 0);
});

test("a synchronous throw frees its slot and a later rejection is observed during drain", async () => {
  const { sdk, clock, view, publications } = setup(1);
  const gate = Promise.withResolvers();
  view.on("ready", () => {
    throw new Error("synthetic listener failure");
  });
  view.on("ready", (_, { publish }) => {
    publish("second listener");
    return gate.promise;
  });
  sdk.emit("ready");
  assert.deepEqual(publications, ["second listener"]);
  assert.equal(view.snapshot().rejected, 1);
  const done = view.dispose();
  gate.reject(new Error("synthetic rejection"));
  assert.deepEqual(await done, {
    state: "drained",
    listeners: 0,
    inFlight: 0,
    fulfilled: 0,
    rejected: 2,
    refused: 0,
    abandoned: 0,
  });
  assert.equal(clock.pendingCount(), 0);
});

test("nested disposal fences the dispatch snapshot and coalesces reentrant abort handlers", async () => {
  const { sdk, clock, view, publications } = setup();
  const gate = Promise.withResolvers();
  const calls = [];
  const drains = [];
  const aborted = [];
  view.on("layout", (_, { signal, publish }) => {
    calls.push("outer");
    signal.addEventListener("abort", () => {
      aborted.push("outer");
      drains.push(view.dispose());
      publish("aborting");
      sdk.emit("layout");
    });
    sdk.emit("disconnect");
    publish("returning");
    return gate.promise;
  });
  view.on("layout", () => calls.push("snapshotted sibling"));
  view.on("disconnect", (_, { signal }) => {
    calls.push("inner");
    signal.addEventListener("abort", () => aborted.push("inner"));
    drains.push(view.dispose());
    return gate.promise;
  });
  sdk.emit("layout");
  assert.deepEqual(calls, ["outer", "inner"]);
  assert.deepEqual(aborted, ["outer", "inner"]);
  assert.deepEqual(publications, []);
  assert.equal(drains.length, 2);
  assert.equal(drains[0], drains[1]);
  assert.equal(view.snapshot().inFlight, 2);
  assert.equal(view.snapshot().listeners, 0);
  assert.equal(clock.pendingCount(), 1);
  gate.resolve();
  assert.equal((await drains[0]).fulfilled, 2);
  assert.equal(clock.pendingCount(), 0);
});

test("a same-board remount rejects stale publication during drain and after the deadline", async (t) => {
  const clock = createTestClock();
  const sdk = createFixtureSdkCallbackDrain({ clock, deadlineMs: 10, maxInFlight: 3 });
  const { subject } = createDiscordFixtures().boards;
  const board = { guildId: subject.guildId, boardId: subject.id };
  const published = [];
  const render = (value) => published.push(value);
  const old = sdk.mount(render);
  const gates = [Promise.withResolvers(), Promise.withResolvers(), Promise.withResolvers()];
  const privateResults = [];
  let unhandled = 0;
  const observe = () => {
    unhandled += 1;
  };
  process.on("unhandledRejection", observe);
  t.after(() => process.off("unhandledRejection", observe));

  old.on("viewport", async ({ index }, { publish }) => {
    const value = await gates[index].promise;
    privateResults.push([value, publish(value)]);
  });
  for (const index of gates.keys()) sdk.emit("viewport", { ...board, index });
  const done = old.dispose();
  const replacement = sdk.mount(render);
  replacement.on("viewport", (value, { publish }) => publish(value));
  const current = { ...board, index: 0 };
  sdk.emit("viewport", current);
  gates[0].resolve("during drain");
  await clock.advanceByAsync(9);
  assert.equal(old.snapshot().state, "draining");
  assert.equal(old.snapshot().inFlight, 2);
  assert.deepEqual(published, [current]);
  await clock.advanceByAsync(1);
  const receipt = await done;
  assert.deepEqual(receipt, {
    state: "deadline",
    listeners: 0,
    inFlight: 0,
    fulfilled: 1,
    rejected: 0,
    refused: 0,
    abandoned: 2,
  });
  assert.ok(Object.isFrozen(receipt));
  assert.equal(clock.pendingCount(), 0);
  gates[1].resolve("after deadline");
  gates[2].reject(new Error("late failure"));
  // Yield an event-loop turn so an unobserved rejection would reach node:test.
  await clock.advanceByAsync(0);
  assert.equal(unhandled, 0);
  assert.deepEqual(privateResults, [
    ["during drain", false],
    ["after deadline", false],
  ]);
  assert.equal(old.dispose(), done);
  assert.deepEqual(old.snapshot(), receipt);
  sdk.emit("viewport", board);
  assert.deepEqual(published, [current, board]);
  assert.equal((await replacement.dispose()).fulfilled, 2);
  assert.equal(clock.pendingCount(), 0);
});

test("the injected clock orders equal-time settlements and cleanup preserves other timers", async () => {
  const { sdk, clock, view } = setup();
  const gate = Promise.withResolvers();
  let sentinel = 0;
  clock.setTimeout(() => {
    sentinel += 1;
  }, 11);
  clock.setTimeout(gate.resolve, 10);
  view.on("ready", () => gate.promise);
  sdk.emit("ready");
  const done = view.dispose();
  await clock.advanceByAsync(10);
  assert.equal((await done).state, "drained");
  assert.equal(clock.pendingCount(), 1);
  clock.advanceBy(1);
  assert.equal(sentinel, 1);
  assert.equal(clock.pendingCount(), 0);
});

test("an unavailable deadline still retires the view without disturbing the occupied clock", async () => {
  const clock = createTestClock({ maxTimers: 1 });
  const sdk = createFixtureSdkCallbackDrain({ clock, deadlineMs: 10 });
  const view = sdk.mount(() => {});
  const gate = Promise.withResolvers();
  const signals = [];
  const sentinel = clock.setTimeout(() => {}, 50);
  view.on("reconnect", (_, { signal }) => {
    signals.push(signal);
    return gate.promise;
  });
  sdk.emit("reconnect");
  const done = view.dispose();
  const receipt = await done;
  assert.equal(receipt.state, "timer_failed");
  assert.equal(receipt.abandoned, 1);
  assert.equal(signals[0].aborted, true);
  sdk.emit("reconnect");
  assert.equal(signals.length, 1);
  assert.equal(clock.pendingCount(), 1);
  gate.reject(new Error("after timer failure"));
  await clock.advanceByAsync(0);
  assert.deepEqual(view.snapshot(), receipt);
  clock.clearTimeout(sentinel);
  assert.equal(clock.pendingCount(), 0);
});

test("a retired continuation cannot mutate a published object retained across remount", async () => {
  const { sdk, view, publications, clock } = setup();
  const gate = Promise.withResolvers();
  view.on("layout", async (value, { publish }) => {
    publish(value);
    await gate.promise;
    value.viewport.width = 99;
  });
  sdk.emit("layout", { viewport: { width: 20 } });
  const done = view.dispose();
  const replacement = sdk.mount((value) => publications.push(value));
  gate.resolve();
  assert.equal((await done).fulfilled, 1);
  assert.deepEqual(publications, [{ viewport: { width: 20 } }]);
  await replacement.dispose();
  assert.equal(clock.pendingCount(), 0);
});

test("cooperative cancellation clears callback and drain timers without aborting a peer view", async () => {
  const { sdk, view, clock } = setup();
  const peerValues = [];
  const peer = sdk.mount((value) => peerValues.push(value));
  let aborts = 0;
  function listener(value, { publish, signal }) {
    return new Promise((resolve, reject) => {
      const timer = clock.setTimeout(() => {
        publish(value);
        resolve();
      }, 5);
      signal.addEventListener(
        "abort",
        () => {
          aborts += 1;
          clock.clearTimeout(timer);
          reject(signal.reason);
        },
        { once: true },
      );
    });
  }
  view.on("ready", listener);
  peer.on("ready", listener);
  sdk.emit("ready", "peer only");
  const done = view.dispose();
  assert.equal(view.dispose(), done);
  assert.equal((await done).rejected, 1);
  assert.equal(aborts, 1);
  assert.equal(clock.pendingCount(), 1);
  await clock.advanceByAsync(5);
  assert.deepEqual(peerValues, ["peer only"]);
  assert.equal((await peer.dispose()).fulfilled, 1);
  assert.equal(aborts, 1);
  assert.equal(clock.pendingCount(), 0);
});

test("retirement while copying a publication blocks the final delivery", async () => {
  const { sdk, view, clock, publications } = setup();
  const outcomes = [];
  view.on("ready", (_, { publish }) => {
    outcomes.push(
      publish({
        get layout() {
          view.dispose();
          return "stale";
        },
      }),
    );
  });
  sdk.emit("ready");
  assert.deepEqual(outcomes, [false]);
  assert.deepEqual(publications, []);
  assert.equal((await view.dispose()).fulfilled, 1);
  assert.equal(clock.pendingCount(), 0);
});

test("a snapshotted callback still belongs to the active view after off during delivery", async () => {
  const { view, sdk, clock } = setup();
  const gate = Promise.withResolvers();
  const signals = [];
  view.on("ready", () => off());
  const off = view.on("ready", (_, { signal }) => {
    signals.push(signal);
    return gate.promise;
  });
  sdk.emit("ready");
  sdk.emit("ready");
  assert.equal(signals.length, 1);
  const done = view.dispose();
  assert.equal(signals[0].aborted, true);
  gate.resolve();
  assert.equal((await done).fulfilled, 3);
  assert.equal(clock.pendingCount(), 0);
});

test("a timer cleanup fault is reported without losing the last settlement", async () => {
  const clock = createTestClock();
  const sdk = createFixtureSdkCallbackDrain({
    deadlineMs: 10,
    clock: {
      setTimeout: clock.setTimeout,
      clearTimeout(handle) {
        clock.clearTimeout(handle);
        throw new Error("synthetic cleanup fault");
      },
    },
  });
  const view = sdk.mount(() => {});
  const gate = Promise.withResolvers();
  view.on("ready", () => gate.promise);
  sdk.emit("ready");
  const done = view.dispose();
  gate.resolve();
  const receipt = await done;
  assert.equal(receipt.state, "timer_failed");
  assert.equal(receipt.fulfilled, 1);
  assert.equal(receipt.abandoned, 0);
  assert.equal(clock.pendingCount(), 0);
});
