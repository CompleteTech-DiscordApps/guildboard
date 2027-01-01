# Debugging a fixture that fails in a group

This guide is for a Node fixture that passes by itself and fails beside other
tests. Keep the failure and callback registration order visible. Within a file,
compare fresh clocks and fixtures per test with shared module state, timers,
listeners, and mutable default objects.

## Reproduce the boundary

Use the configured Node 24 runtime. First run one test file, then a focused
serial group:

```sh
node --version
node --test tests/engineering/sdk-schedule.test.mjs
node --test --test-concurrency=1 tests/engineering/sdk-schedule.test.mjs tests/engineering/sdk-reconnect-schedule.test.mjs
```

The first command should report Node 24. These tests import local support:
`createTestClock` and `createFakeEmbeddedSdk` from
`tests/support/index.mjs`, and `createSdkSchedule` from
`tests/support/sdk-schedule.mjs`.

When two cases register scheduled callbacks on one clock, equal deadlines fire
in registration order. Both callbacks can then appear in the first case's
observation. The example captures that leak and the corrected isolated
observations.

<!-- BEGIN: dependency-free-example -->
```javascript
import assert from "node:assert/strict";
import { createTestClock } from "./tests/support/clock.mjs";
import { createFakeEmbeddedSdk } from "./tests/support/discord.mjs";
import { createSdkSchedule } from "./tests/support/sdk-schedule.mjs";

const sharedClock = createTestClock({ initialTime: 0 });
const sharedA = createFakeEmbeddedSdk();
const sharedB = createFakeEmbeddedSdk();
const leaked = [];
sharedA.on("ready", () => leaked.push("case-a"));
sharedB.on("ready", () => leaked.push("case-b"));
const scheduleA = createSdkSchedule({ sdk: sharedA, clock: sharedClock });
const scheduleB = createSdkSchedule({ sdk: sharedB, clock: sharedClock });
let isolated;

try {
  // Equal deadlines fire in registration FIFO order: A, then B.
  scheduleA.schedule([{ at: 10, event: "ready" }]);
  scheduleB.schedule([{ at: 10, event: "ready" }]);
  sharedClock.runNext();
  const before = { pending: sharedClock.pendingCount(), observed: [...leaked] };
  assert.equal(before.pending, 1);
  assert.deepEqual(before.observed, ["case-a"]);
  // The next case's callback is still registered on the shared clock.
  sharedClock.runAll();
  assert.deepEqual(leaked, ["case-a", "case-b"]);

  const clockA = createTestClock({ initialTime: 0 });
  const clockB = createTestClock({ initialTime: 0 });
  const sdkA = createFakeEmbeddedSdk();
  const sdkB = createFakeEmbeddedSdk();
  const received = [];
  sdkA.on("ready", () => received.push("case-a"));
  sdkB.on("ready", () => received.push("case-b"));
  const isolatedA = createSdkSchedule({ sdk: sdkA, clock: clockA });
  const isolatedB = createSdkSchedule({ sdk: sdkB, clock: clockB });
  isolated = { isolatedA, isolatedB, clockA, clockB };
  isolatedA.schedule([{ at: 10, event: "ready" }]);
  isolatedB.schedule([{ at: 10, event: "ready" }]);
  clockA.advanceBy(10);
  const isolatedObservation = [...received];
  assert.equal(clockB.pendingCount(), 1);
  assert.deepEqual(isolatedObservation, ["case-a"]);

  // Simulate an exception in case B and run the same cleanup a t.after hook
  // would run. The remaining pending timer is cleared, even after a throw.
  try {
    throw new Error("injected case failure");
  } catch (error) {
    assert.equal(error.message, "injected case failure");
  } finally {
    isolated.isolatedA.dispose();
    isolated.isolatedB.dispose();
    isolated.clockA.clearAll();
    isolated.clockB.clearAll();
  }
  const after = { pending: clockB.pendingCount(), observed: [...received] };
  assert.equal(after.pending, 0);
  assert.deepEqual(after.observed, ["case-a"]);
  console.log(JSON.stringify({ before, after }));
} finally {
  scheduleA.dispose();
  scheduleB.dispose();
  sharedClock.clearAll();
  if (isolated) {
    isolated.isolatedA.dispose();
    isolated.isolatedB.dispose();
    isolated.clockA.clearAll();
    isolated.clockB.clearAll();
  }
}
```
<!-- END: dependency-free-example -->

The example prints one JSON object. `before.pending` is one after the first
FIFO callback; running the shared clock again proves case B's callback was
still registered. `after` shows case A's isolated delivery and zero pending
case B work after cleanup ran on an injected exception. Each isolated clock
owns one callback; advancing A cannot fire B's work. In a `node:test` case, use
`createTestSupport(t)` from `tests/support/index.mjs`; it registers clock
cleanup with `t.after`. Register other resource cleanup with `t.after` too and
assert pending work is zero at teardown. Disposal for one case should preserve
another case's work until its own cleanup.

Run this guide's Python unittest from the repository root. It extracts the
marked JavaScript block, runs it with Node 24 under a timeout, and checks the
before and after observations. This is a local check of the example, not
hosted CI or application coverage. Set `NODE_BINARY` to the Node 24 executable
if it is not on PATH; the verification test otherwise uses PATH.

## Read the root runner's evidence

The root `npm test` runs `scripts/engineering/test.mjs`. That runner first
invokes `npm run build`, recursively discovers matching JavaScript and
TypeScript test filenames (skipping hidden paths and listed output folders),
sorts them, builds the database workspace if a discovered database TypeScript
test needs it, then passes the files to `node:test` with file concurrency one.
TypeScript test paths must map to an existing compiled test in the relevant
`dist` folder. A build failure, discovery error, missing compiled file, or
empty test list occurs before suite execution; distinguish those from an
assertion failure.

Use this sequence for a group-only failure:

1. Run the single file. If it fails alone too, inspect that test and its direct
   prerequisites first.
2. Run the root command and identify whether failure occurred during build,
   discovery or compiled-file mapping, or an actual assertion.
3. Compare a focused serial group with the standalone run. If only the group
   fails, Node 24 normally uses a separate process for each test file, including
   with serial concurrency and in the root runner. Inspect shared external resources
   such as files, ports, or databases across files. Within one file, or when
   process isolation is disabled, inspect module singletons, listeners, timers,
   mutable fixtures, environment edits, and registration-order assumptions.
4. Reverse likely neighbor order where the runner permits it. Log registration points and callback
   observations, not only final state. Give each test a new clock and fixture,
   assert pending work is zero at teardown, and make cleanup survive exceptions.

`npm run test:engineering` is a separate command: it builds the auth workspace
and runs `tests/engineering/*.test.mjs` with
`node --test --test-concurrency=1`. It is useful for these fixtures but does
not exercise root discovery or every workspace build prerequisite. Record the
exact command and Node version so a focused pass is not confused with the root
runner or hosted CI.
