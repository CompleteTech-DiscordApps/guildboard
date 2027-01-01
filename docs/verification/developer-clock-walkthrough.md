# Reproduce callback ordering with the test clock

This offline exercise follows two callbacks due together, cancels a third
action, and lets a promise continuation schedule more work. It uses seeded
test IDs and `createTestSupport`; it does not choose an SDK, SQL, or production
scheduling design.

Start at the repository root and run
`python3 -B -m unittest tests/verification/test_developer_clock_walkthrough.py -v`.
The check always verifies the marked example and local references. When Node
24 is available, it also runs the standalone example and checks its trace.
No npm packages are needed.

The clock orders by due time, then FIFO registration order. Synchronous
`advanceBy` fires timer callbacks and advances to its target without draining
promise continuations between callbacks. Those continuations run after the
call returns, so a timer they schedule is relative to the target time.
`advanceByAsync` yields before choosing a due timer and after each callback;
it lets continuations run at the callback's due time and considers their new
timers before advancing to the target. These are local helper behaviors from
[`clock.mjs`](../../tests/support/clock.mjs), covered by the longer chain cases
in [`t12-test-clock-ids.test.mjs`](../../tests/engineering/t12-test-clock-ids.test.mjs).
Seeded IDs come from [`ids.mjs`](../../tests/support/ids.mjs).

<!-- developer-clock -->
```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestSupport } from "../support/index.mjs";

test("replay equal-time callbacks with recorded seed 42", async (t) => {
  const clocks = [];
  async function scenario(sub, advance, sync = false) {
    const { clock, ids } = createTestSupport(sub, { initialTime: 0, seed: 42 });
    clocks.push(clock);
    const trace = [{ event: "seeded-action", seed: ids.seed, id: ids.nextUuid() }];
    clock.setTimeout(() => {
      trace.push({ event: "first", at: clock.nowMs() });
      Promise.resolve().then(() => {
        trace.push({ event: "continuation", at: clock.nowMs() });
        clock.setTimeout(() => trace.push({ event: "continuation-timer", at: clock.nowMs() }), 5);
      });
    }, 10);
    const cancelled = clock.setTimeout(() => trace.push({ event: "cancelled", at: clock.nowMs() }), 10);
    clock.setTimeout(() => trace.push({ event: "peer", at: clock.nowMs() }), 10);
    clock.clearTimeout(cancelled);
    assert.equal(await advance(clock), sync ? 2 : 3);
    if (sync) {
      await Promise.resolve();
      assert.equal(clock.advanceBy(5), 1);
    }
    clock.setTimeout(() => {}, 1000);
    assert.equal(clock.pendingCount(), 1);
    return trace;
  }

  let syncTrace;
  let asyncTrace;
  await t.test("synchronous advancement", async (sub) => {
    syncTrace = await scenario(sub, (clock) => clock.advanceBy(20), true);
  });
  assert.equal(clocks[0].pendingCount(), 0, "subtest cleanup clears its pending timer");
  await t.test("asynchronous advancement", async (sub) => {
    asyncTrace = await scenario(sub, (clock) => clock.advanceByAsync(20));
  });
  assert.equal(clocks[1].pendingCount(), 0, "subtest cleanup clears its pending timer");
  const id = syncTrace[0].id;
  assert.equal(asyncTrace[0].id, id);
  assert.deepEqual(syncTrace, [
    { event: "seeded-action", seed: 42, id },
    { event: "first", at: 10 }, { event: "peer", at: 10 },
    { event: "continuation", at: 20 }, { event: "continuation-timer", at: 25 },
  ]);
  assert.deepEqual(asyncTrace, [
    { event: "seeded-action", seed: 42, id },
    { event: "first", at: 10 }, { event: "continuation", at: 10 },
    { event: "peer", at: 10 }, { event: "continuation-timer", at: 15 },
  ]);
  console.log(JSON.stringify({ sync: syncTrace, async: asyncTrace }));
});
```

In the synchronous trace both timer callbacks run at simulated time 10.
`advanceBy(20)` then finishes, and the promise continuation sees time 20;
its timer is due at 25. In the asynchronous trace, the continuation runs at
10 and adds a timer due at 15. The already due peer still runs first at 10.
The cancelled action never appears. `createTestSupport(sub, ...)` registers
cleanup with each subtest lifecycle. Each subtest leaves one timer pending on
purpose; the parent checks that the timer is cleared after that subtest ends.

The UUID is repeatable from seed `42`. Rerun with the same seed to reproduce
the IDs and ordering. The [support README](../../tests/support/README.md)
documents the helper API.

This proves local helper behavior only. Browser, Discord, SQL, and production
scheduler behavior remain outside this exercise.
