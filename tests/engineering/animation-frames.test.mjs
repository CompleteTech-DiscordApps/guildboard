import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createAnimationFrames } from "../support/animation-frames.mjs";

function fixture(t, options = undefined) {
  const clock = createTestClock();
  const frames = createAnimationFrames({ clock, ...options });
  t.after(() => frames.assertIdle());
  return { clock, frames };
}

test("one explicit frame shares one monotonic timestamp across callbacks", (t) => {
  const { clock, frames } = fixture(t);
  const seen = [];
  frames.requestAnimationFrame((time) => seen.push(["first", time]));
  frames.requestAnimationFrame((time) => seen.push(["second", time]));

  assert.equal(frames.step(25), 2);
  assert.deepEqual(seen, [
    ["first", 25],
    ["second", 25],
  ]);
  assert.equal(clock.monotonicMs(), 25);
  assert.equal(frames.pendingCount(), 0);
  frames.assertIdle();
});

test("callbacks registered during dispatch wait for the next frame", (t) => {
  const { frames } = fixture(t);
  const seen = [];
  frames.requestAnimationFrame((time) => {
    seen.push(["outer", time]);
    frames.requestAnimationFrame((nestedTime) => seen.push(["nested", nestedTime]));
  });

  assert.equal(frames.step(16), 1);
  assert.deepEqual(seen, [["outer", 16]]);
  assert.equal(frames.step(16), 1);
  assert.deepEqual(seen, [
    ["outer", 16],
    ["nested", 32],
  ]);
});

test("a callback can cancel a later callback in the same frame", (t) => {
  const { frames } = fixture(t);
  const seen = [];
  let later;
  frames.requestAnimationFrame(() => {
    seen.push("canceller");
    frames.cancelAnimationFrame(later);
  });
  later = frames.requestAnimationFrame(() => seen.push("cancelled"));

  assert.equal(frames.step(), 1);
  assert.deepEqual(seen, ["canceller"]);
  assert.deepEqual(frames.pendingHandles(), []);
});

test("clients are independent and cancelling a foreign handle has no effect", (t) => {
  const clock = createTestClock();
  const first = createAnimationFrames({ clock });
  const second = createAnimationFrames({ clock });
  t.after(() => first.assertIdle());
  t.after(() => second.assertIdle());
  const seen = [];
  const foreign = first.requestAnimationFrame(() => seen.push("first"));
  const local = second.requestAnimationFrame(() => seen.push("second"));
  assert.notEqual(foreign, local);
  second.cancelAnimationFrame(foreign);

  assert.equal(first.step(5), 1);
  assert.deepEqual(seen, ["first"]);
  assert.equal(second.pendingCount(), 1);
  assert.equal(second.step(7), 1);
  assert.deepEqual(seen, ["first", "second"]);
  assert.equal(clock.monotonicMs(), 12);
});

test("callback failures are isolated and retained for inspection", (t) => {
  const { frames } = fixture(t);
  const failure = new Error("synthetic callback failure");
  const seen = [];
  const failedHandle = frames.requestAnimationFrame(() => {
    throw failure;
  });
  frames.requestAnimationFrame(() => seen.push("continued"));

  assert.equal(frames.step(), 2);
  assert.deepEqual(seen, ["continued"]);
  assert.deepEqual(frames.failures(), [{ handle: failedHandle, error: failure }]);
  assert.deepEqual(frames.failures(), [{ handle: failedHandle, error: failure }]);
  assert.equal(frames.pendingCount(), 0);
});

test("pending callbacks and cumulative frame steps are bounded without partial work", (t) => {
  const { frames } = fixture(t, { maxCallbacks: 2, maxSteps: 2 });
  const first = frames.requestAnimationFrame(() => {});
  const second = frames.requestAnimationFrame(() => {});
  assert.throws(() => frames.requestAnimationFrame(() => {}), /capacity/i);
  assert.deepEqual(frames.pendingHandles(), [first, second]);
  assert.equal(frames.step(), 2);
  assert.equal(frames.step(), 0);
  assert.throws(() => frames.step(), /step limit/i);
  assert.deepEqual(frames.pendingHandles(), []);
});

test("a long pause advances only the explicit frame and preserves the clock reading", (t) => {
  const { clock, frames } = fixture(t);
  clock.advanceBy(86_400_000);
  let seen;
  frames.requestAnimationFrame((time) => {
    seen = time;
  });

  assert.equal(frames.step(1_000), 1);
  assert.equal(seen, 86_401_000);
  assert.equal(clock.monotonicMs(), seen);
});

test("a rendering consumer suspends, resumes queued work, then disposes it", (t) => {
  const { frames } = fixture(t);
  function createConsumer() {
    let suspended = false;
    let disposed = false;
    let dirty = false;
    let queued;
    let renders = 0;
    function schedule() {
      if (disposed || suspended || !dirty || queued !== undefined) return;
      queued = frames.requestAnimationFrame(() => {
        queued = undefined;
        if (disposed || suspended || !dirty) return;
        dirty = false;
        renders += 1;
      });
    }
    return {
      invalidate() {
        if (disposed) return;
        dirty = true;
        schedule();
      },
      suspend() {
        suspended = true;
      },
      resume() {
        if (disposed) return;
        suspended = false;
        schedule();
      },
      dispose() {
        disposed = true;
        if (queued !== undefined) frames.cancelAnimationFrame(queued);
        queued = undefined;
      },
      renderCount: () => renders,
    };
  }

  const consumer = createConsumer();
  consumer.invalidate();
  consumer.suspend();
  assert.equal(frames.step(), 1);
  assert.equal(consumer.renderCount(), 0);
  assert.equal(frames.pendingCount(), 0);

  consumer.resume();
  assert.equal(frames.step(), 1);
  assert.equal(consumer.renderCount(), 1);
  consumer.invalidate();
  consumer.dispose();
  assert.equal(frames.step(), 0);
  consumer.resume();
  consumer.invalidate();
  assert.equal(consumer.renderCount(), 1);
  frames.assertIdle();
});

test("teardown assertion reports queued handles", (t) => {
  const { frames } = fixture(t);
  const handle = frames.requestAnimationFrame(() => {});
  assert.throws(() => frames.assertIdle(), new RegExp(String(handle)));
  frames.cancelAnimationFrame(handle);
  frames.assertIdle();
});

test("invalid inputs and failed clock advancement leave queued callbacks untouched", (t) => {
  let reading = 0;
  let failAdvance = true;
  const clock = {
    monotonicMs: () => reading,
    advanceBy(deltaMs) {
      if (failAdvance) throw new Error("synthetic clock failure");
      reading += deltaMs;
    },
  };
  const frames = createAnimationFrames({ clock, maxSteps: 1 });
  t.after(() => frames.assertIdle());
  const handle = frames.requestAnimationFrame(() => {});
  assert.throws(() => frames.requestAnimationFrame(null), /function/i);
  assert.throws(() => frames.step(-1), /delta/i);
  assert.throws(() => frames.step(), /synthetic clock failure/);
  assert.deepEqual(frames.pendingHandles(), [handle]);

  failAdvance = false;
  assert.equal(frames.step(), 1);
  assert.deepEqual(frames.pendingHandles(), []);
  assert.equal(reading, 16);
});

test("scheduler leaves ambient animation-frame globals unchanged", (t) => {
  const beforeRequest = globalThis.requestAnimationFrame;
  const beforeCancel = globalThis.cancelAnimationFrame;
  const { frames } = fixture(t);
  frames.requestAnimationFrame(() => {});
  frames.step();
  assert.equal(globalThis.requestAnimationFrame, beforeRequest);
  assert.equal(globalThis.cancelAnimationFrame, beforeCancel);
});
