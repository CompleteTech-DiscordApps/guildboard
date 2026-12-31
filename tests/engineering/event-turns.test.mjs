import assert from "node:assert/strict";
import { test } from "node:test";
import { createEventTurns } from "../support/event-turns.mjs";

test("runs one named task and its fixture microtask checkpoint before the next task", () => {
  const turns = createEventTurns();
  const order = [];

  turns.enqueue("first", () => {
    order.push("first");
    turns.scheduleMicrotask("chain-start", () => {
      order.push("microtask-1");
      turns.scheduleMicrotask("chain-end", () => order.push("microtask-2"));
    });
    turns.enqueue("second", () => order.push("second"));
  });

  assert.equal(turns.step(), true);
  assert.deepEqual(order, ["first", "microtask-1", "microtask-2"]);
  assert.equal(turns.step(), true);
  assert.deepEqual(order, ["first", "microtask-1", "microtask-2", "second"]);
  assert.equal(turns.step(), false);
});

test("keeps independent turn queues isolated", () => {
  const left = createEventTurns();
  const right = createEventTurns();
  const seen = [];

  left.enqueue("left", () => seen.push("left"));
  right.enqueue("right", () => seen.push("right"));
  assert.equal(left.step(), true);
  assert.deepEqual(seen, ["left"]);
  assert.equal(right.pendingCount(), 1);
  assert.equal(right.step(), true);
  assert.deepEqual(seen, ["left", "right"]);
});

test("continues the checkpoint and recovers after a callback exception", () => {
  const turns = createEventTurns();
  const seen = [];
  const failure = new Error("fixture failure");

  turns.enqueue("throws", () => {
    seen.push("task");
    turns.scheduleMicrotask("after-throw", () => seen.push("microtask"));
    throw failure;
  });
  turns.enqueue("recovery", () => seen.push("recovered"));

  assert.throws(
    () => turns.step(),
    (error) => error === failure,
  );
  assert.deepEqual(seen, ["task", "microtask"]);
  assert.equal(turns.step(), true);
  assert.deepEqual(seen, ["task", "microtask", "recovered"]);

  turns.enqueue("throws-undefined", () => {
    throw undefined;
  });
  turns.enqueue("after-undefined", () => seen.push("recovered-again"));
  assert.throws(
    () => turns.step(),
    (error) => error === undefined,
  );
  assert.equal(turns.step(), true);
  assert.deepEqual(seen, ["task", "microtask", "recovered", "recovered-again"]);
});

test("allows cancellation of a pending callback during its checkpoint", () => {
  const turns = createEventTurns();
  const seen = [];
  let cancelled;

  turns.enqueue("schedule-checkpoint", () => {
    turns.scheduleMicrotask("cancel-sibling", () => {
      seen.push("canceller");
      assert.equal(turns.cancel(cancelled), true);
    });
    cancelled = turns.scheduleMicrotask("cancelled-sibling", () => seen.push("cancelled"));
  });

  assert.equal(turns.step(), true);
  assert.deepEqual(seen, ["canceller"]);
  assert.equal(turns.cancel(cancelled), false);
});

test("ignores cancelled microtasks when checking the step work limit", () => {
  const turns = createEventTurns({ maxWorkPerStep: 1 });
  let cancelled;

  turns.enqueue("cancel-before-checkpoint", () => {
    cancelled = turns.scheduleMicrotask("cancelled", () => {
      assert.fail("cancelled microtask must not run");
    });
    assert.equal(turns.cancel(cancelled), true);
  });

  assert.equal(turns.step(), true);
  assert.equal(turns.pendingCount(), 0);
  assert.equal(turns.step(), false);
});

test("releases cancelled queue entries so cancellation cycles stay bounded", () => {
  const turns = createEventTurns({ maxPending: 1 });

  for (let index = 0; index < 1_000; index += 1) {
    const handle = turns.enqueue(`cancel-${index}`, () => {});
    assert.equal(turns.cancel(handle), true);
  }

  const finalHandle = turns.scheduleMicrotask("final", () => {});
  assert.equal(turns.pendingCount(), 1);
  assert.equal(turns.cancel(finalHandle), true);
  assert.equal(turns.pendingCount(), 0);
  assert.equal(turns.step(), false);
});

test("refuses recursive stepping and permits later recovery", () => {
  const turns = createEventTurns();
  turns.enqueue("recursive", () => turns.step());

  assert.throws(() => turns.step(), /Recursive event-turn stepping is not permitted/);
  turns.enqueue("after-recursion", () => {});
  assert.equal(turns.step(), true);
});

test("bounds a self-scheduling microtask loop and retains a finite trace", () => {
  const turns = createEventTurns({ maxWorkPerStep: 4, maxTrace: 8 });
  const repeat = () => turns.scheduleMicrotask("repeat", repeat);
  turns.enqueue("start-loop", repeat);

  assert.throws(() => turns.step(), /Event-turn work limit exceeded/);
  assert.equal(turns.pendingCount(), 1);
  assert.equal(turns.trace().length, 8);
  assert.equal(turns.trace().at(-1).type, "microtask-completed");
});

test("rejects invalid scheduling inputs without changing queued work", () => {
  const turns = createEventTurns({ maxPending: 1 });
  assert.throws(() => turns.enqueue("bad", null), /callback must be a function/);
  assert.throws(() => turns.enqueue("", () => {}), /task name/);
  turns.enqueue("valid", () => {});
  assert.throws(() => turns.scheduleMicrotask("overflow", () => {}), /capacity exceeded/);
  assert.equal(turns.pendingCount(), 1);
});
