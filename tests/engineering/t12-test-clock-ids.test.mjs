import assert from "node:assert/strict";
import { test } from "node:test";
import { ActivityReconnect } from "../../apps/activity/src/reconnect.ts";
import { parseAuditEventV1 } from "../../apps/api/src/audit-evidence.ts";
import {
  COUNTER_PATTERN,
  DECIMAL_ID_PATTERN,
  DEFAULT_INITIAL_EPOCH_MS,
  MAX_EPOCH_MS,
  MAX_TIMER_DELAY_MS,
  U64_MAX,
  UUID_V4_PATTERN,
  createTestClock,
  createTestCounter,
  createTestIdSource,
  createTestSupport,
} from "../support/index.mjs";

function poisonObjects(base = {}) {
  let traps = 0;
  const proxy = new Proxy(base, {
    getPrototypeOf(target) {
      traps++;
      return Reflect.getPrototypeOf(target);
    },
    ownKeys(target) {
      traps++;
      return Reflect.ownKeys(target);
    },
    getOwnPropertyDescriptor(target, key) {
      traps++;
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  });
  const revoked = Proxy.revocable(base, {});
  revoked.revoke();
  const getter = Object.defineProperty({ ...base }, "seed", {
    enumerable: true,
    get() {
      traps++;
      return 1;
    },
  });
  const inherited = Object.create({ seed: 1 });
  return {
    values: [
      null,
      "bad",
      123,
      true,
      [],
      new Date(0),
      new Map(),
      proxy,
      revoked.proxy,
      getter,
      inherited,
    ],
    trapCount: () => traps,
  };
}

test("clock starts at deterministic UTC defaults and advances across calendar boundaries", () => {
  const clock = createTestClock();
  assert.equal(clock.nowMs(), DEFAULT_INITIAL_EPOCH_MS);
  assert.equal(clock.now(), DEFAULT_INITIAL_EPOCH_MS);
  assert.equal(clock.nowIso(), "2026-01-01T00:00:00.000Z");
  assert.equal(clock.monotonicMs(), 0);
  assert.equal(clock.isAvailable(), true);
  assert.equal(clock.pendingCount(), 0);
  assert.equal(clock.nextDueMs(), undefined);

  const snapshotDate = clock.nowDate();
  assert.equal(snapshotDate.toISOString(), "2026-01-01T00:00:00.000Z");
  snapshotDate.setUTCFullYear(1999);
  assert.equal(clock.nowIso(), "2026-01-01T00:00:00.000Z");

  assert.equal(clock.advanceBy(0), 0);
  assert.equal(clock.nowMs(), DEFAULT_INITIAL_EPOCH_MS);
  assert.equal(clock.monotonicMs(), 0);

  assert.equal(clock.advanceBy(1_500), 0);
  assert.equal(clock.nowIso(), "2026-01-01T00:00:01.500Z");
  assert.equal(clock.monotonicMs(), 1_500);

  assert.equal(clock.advanceTo("2026-01-02T00:00:00Z"), 0);
  assert.equal(clock.nowIso(), "2026-01-02T00:00:00.000Z");
  assert.equal(clock.monotonicMs(), 86_400_000);

  const targetDate = new Date("2026-01-02T01:02:03.004Z");
  assert.equal(clock.advanceTo(targetDate), 0);
  assert.equal(clock.nowIso(), "2026-01-02T01:02:03.004Z");
  assert.equal(clock.monotonicMs(), 86_400_000 + 3_723_004);

  const leapClock = createTestClock({
    initialTime: "2024-02-29T23:59:59.900Z",
    initialMonotonicMs: 500,
  });
  leapClock.advanceBy(100);
  assert.equal(leapClock.nowIso(), "2024-03-01T00:00:00.000Z");
  assert.equal(leapClock.monotonicMs(), 600);

  const boundaryClock = createTestClock({ initialTime: MAX_EPOCH_MS - 5 });
  boundaryClock.advanceBy(5);
  assert.equal(boundaryClock.nowMs(), MAX_EPOCH_MS);
  assert.equal(boundaryClock.nowIso(), "9999-12-31T23:59:59.999Z");
});

test("server-time expiry and unavailable-time boundaries fail closed without side effects", () => {
  const clock = createTestClock({ initialTime: "2026-06-15T12:00:00.000Z" });
  const grantExpiresAtMs = Date.parse("2026-06-15T12:05:00.000Z");
  const committedMutations = [];

  function authorizeWrite(operationId) {
    if (!clock.isAvailable()) {
      return { ok: false, code: "DEPENDENCY_UNAVAILABLE" };
    }
    const serverNow = clock.nowMs();
    if (serverNow >= grantExpiresAtMs) {
      return { ok: false, code: "FORBIDDEN" };
    }
    committedMutations.push({ operationId, committedAt: clock.nowIso() });
    return { ok: true };
  }

  clock.advanceBy(4 * 60 * 1_000 + 59_999);
  assert.deepEqual(authorizeWrite("op-before-cutoff"), { ok: true });
  assert.equal(committedMutations.length, 1);

  clock.setAvailable(false);
  assert.equal(clock.isAvailable(), false);
  assert.equal(clock.monotonicMs(), 299_999);
  for (const readTime of [
    () => clock.now(),
    () => clock.nowMs(),
    () => clock.nowIso(),
    () => clock.nowDate(),
  ]) {
    assert.throws(readTime, {
      name: "Error",
      message: "Server time unavailable",
    });
  }
  assert.deepEqual(authorizeWrite("op-without-time"), {
    ok: false,
    code: "DEPENDENCY_UNAVAILABLE",
  });
  assert.equal(committedMutations.length, 1);
  assert.throws(() => clock.setAvailable("yes"), { name: "TypeError" });
  assert.equal(clock.isAvailable(), false);

  clock.setAvailable(true);
  assert.equal(clock.nowIso(), "2026-06-15T12:04:59.999Z");

  clock.advanceBy(1);
  assert.equal(clock.nowMs(), grantExpiresAtMs);
  assert.deepEqual(authorizeWrite("op-at-cutoff"), { ok: false, code: "FORBIDDEN" });
  clock.advanceBy(1_000);
  assert.deepEqual(authorizeWrite("op-after-cutoff"), { ok: false, code: "FORBIDDEN" });
  assert.deepEqual(committedMutations, [
    { operationId: "op-before-cutoff", committedAt: "2026-06-15T12:04:59.999Z" },
  ]);
});

test("invalid clock options and refused advances or timer registrations leave zero side effects", () => {
  const poisoned = poisonObjects({ initialTime: 0 });
  for (const bad of poisoned.values) {
    assert.throws(() => createTestClock(bad), { name: "TypeError" });
  }
  assert.equal(poisoned.trapCount(), 0);

  for (const badOptions of [
    { unknownOption: 1 },
    { available: 1 },
    { initialTime: -1 },
    { initialTime: 1.5 },
    { initialTime: Number.NaN },
    { initialTime: MAX_EPOCH_MS + 1 },
    { initialTime: "2026-02-30T00:00:00.000Z" },
    { initialTime: "2026-13-01T00:00:00.000Z" },
    { initialTime: "2026-01-01 00:00:00Z" },
    { initialTime: new Date(Number.NaN) },
    { initialMonotonicMs: -1 },
    { initialMonotonicMs: 0.25 },
    { maxTimers: 0 },
    { maxTimers: 65_537 },
    { maxSteps: 0 },
    { maxSteps: 1_000_001 },
  ]) {
    assert.throws(() => createTestClock(badOptions), /Error/);
  }

  const clock = createTestClock({ initialTime: "2026-01-01T00:01:00.000Z", maxTimers: 2 });
  const fired = [];
  clock.setTimeout(() => fired.push("scheduled"), 50);
  const beforeMs = clock.nowMs();
  const beforeMonotonic = clock.monotonicMs();

  for (const badDelta of [-1, -0.5, 1.25, Number.NaN, Number.POSITIVE_INFINITY, "50", true, null]) {
    assert.throws(() => clock.advanceBy(badDelta), /Error/);
  }
  assert.throws(() => clock.advanceBy(MAX_EPOCH_MS), { name: "RangeError" });

  for (const badTarget of [
    beforeMs - 1,
    "2026-01-01T00:00:59.999Z",
    "2026-02-29T00:00:00.000Z",
    -1,
    Number.NaN,
  ]) {
    assert.throws(() => clock.advanceTo(badTarget), /Error/);
  }

  assert.throws(() => clock.setTimeout("not-a-fn", 10), { name: "TypeError" });
  assert.throws(() => clock.setInterval(null, 10), { name: "TypeError" });
  for (const badDelay of [-1, 0.5, Number.NaN, MAX_TIMER_DELAY_MS + 1, "10"]) {
    assert.throws(() => clock.setTimeout(() => fired.push("bad"), badDelay), {
      name: "RangeError",
    });
  }
  for (const badInterval of [0, -10, 2.5, Number.NaN, MAX_TIMER_DELAY_MS + 1]) {
    assert.throws(() => clock.setInterval(() => fired.push("bad"), badInterval), {
      name: "RangeError",
    });
  }

  assert.equal(clock.nowMs(), beforeMs);
  assert.equal(clock.monotonicMs(), beforeMonotonic);
  assert.equal(clock.pendingCount(), 1);
  assert.deepEqual(fired, []);

  const second = clock.setTimeout(() => fired.push("second"), 100);
  assert.equal(clock.pendingCount(), 2);
  assert.throws(() => clock.setTimeout(() => fired.push("overflow"), 150), {
    name: "RangeError",
    message: "Timer capacity exceeded",
  });
  assert.equal(clock.pendingCount(), 2);

  clock.clearTimeout(second);
  assert.equal(clock.pendingCount(), 1);
  clock.setTimeout(() => fired.push("replacement"), 75);
  assert.equal(clock.advanceBy(100), 2);
  assert.deepEqual(fired, ["scheduled", "replacement"]);
});

test("timers fire in strict due-time and FIFO tie-break order with exact callback server time", () => {
  const clock = createTestClock({ initialTime: 1_000 });
  const events = [];

  clock.setTimeout(
    function late(label) {
      events.push([label, clock.nowMs(), clock.monotonicMs(), this]);
    },
    200,
    "due-1200",
  );

  clock.setTimeout(() => {
    events.push(["due-1100-first", clock.nowMs(), clock.monotonicMs()]);
    clock.setTimeout(() => {
      events.push(["due-1100-nested-zero", clock.nowMs(), clock.monotonicMs()]);
    }, 0);
    clock.setTimeout(() => {
      events.push(["due-1150-nested", clock.nowMs(), clock.monotonicMs()]);
    }, 50);
  }, 100);

  clock.setTimeout(() => {
    events.push(["due-1100-second", clock.nowMs(), clock.monotonicMs()]);
  }, 100);

  clock.setTimeout(() => {
    events.push(["due-1000-immediate", clock.nowMs(), clock.monotonicMs()]);
  });

  assert.equal(clock.nextDueMs(), 1_000);
  assert.equal(clock.advanceBy(40), 1);
  assert.equal(clock.nowMs(), 1_040);
  assert.deepEqual(events, [["due-1000-immediate", 1_000, 0]]);

  clock.setTimeout(() => {
    events.push(["due-1100-registered-at-1040", clock.nowMs(), clock.monotonicMs()]);
  }, 60);

  assert.equal(clock.advanceBy(260), 6);
  assert.equal(clock.nowMs(), 1_300);
  assert.equal(clock.monotonicMs(), 300);
  assert.equal(clock.pendingCount(), 0);
  assert.deepEqual(events, [
    ["due-1000-immediate", 1_000, 0],
    ["due-1100-first", 1_100, 100],
    ["due-1100-second", 1_100, 100],
    ["due-1100-registered-at-1040", 1_100, 100],
    ["due-1100-nested-zero", 1_100, 100],
    ["due-1150-nested", 1_150, 150],
    ["due-1200", 1_200, 200, undefined],
  ]);
});

test("cancellation, intervals, runNext, runAll and cross-clock handle isolation behave deterministically", () => {
  const clockA = createTestClock({ initialTime: 0 });
  const clockB = createTestClock({ initialTime: 0 });
  const log = [];

  let peerHandle;
  const handleOnA = clockA.setTimeout(() => {
    log.push("A-first");
    clockA.clearTimeout(peerHandle);
  }, 50);
  peerHandle = clockA.setTimeout(() => log.push("A-cancelled-peer"), 50);
  const handleOnB = clockB.setTimeout(() => log.push("B-isolated"), 50);

  // Attempting to clear A's handle on B or forged handles on A must do nothing.
  clockB.clearTimeout(handleOnA);
  clockA.clearTimeout(handleOnB);
  clockA.clearTimeout(undefined);
  clockA.clearTimeout(null);
  clockA.clearTimeout(1);
  clockA.clearTimeout({ id: 1 });

  assert.equal(clockA.runNext(), true);
  assert.equal(clockA.nowMs(), 50);
  assert.equal(clockA.runNext(), false);
  assert.equal(clockB.pendingCount(), 1);
  assert.equal(clockB.runAll(), 1);
  assert.deepEqual(log, ["A-first", "B-isolated"]);

  const ticks = [];
  const interval = clockA.setInterval(
    (prefix) => {
      ticks.push(`${prefix}:${clockA.nowMs()}`);
      if (ticks.length === 3) {
        clockA.clearInterval(interval);
      }
    },
    25,
    "tick",
  );

  assert.equal(clockA.advanceBy(200), 3);
  assert.equal(clockA.nowMs(), 250);
  assert.equal(clockA.pendingCount(), 0);
  assert.deepEqual(ticks, ["tick:75", "tick:100", "tick:125"]);

  clockA.setTimeout(() => ticks.push("never-1"), 10);
  clockA.setInterval(() => ticks.push("never-2"), 10);
  assert.equal(clockA.clearAll(), 2);
  assert.equal(clockA.pendingCount(), 0);
  assert.equal(clockA.advanceBy(100), 0);
  assert.deepEqual(ticks, ["tick:75", "tick:100", "tick:125"]);
});

test("step limits, callback exceptions and concurrent or reentrant advances preserve queue integrity", async () => {
  const loopClock = createTestClock({ initialTime: 0, maxSteps: 5 });
  loopClock.setInterval(() => {}, 10);
  assert.throws(() => loopClock.runAll(), {
    name: "RangeError",
    message: "Timer step limit exceeded",
  });
  assert.equal(loopClock.nowMs(), 50);
  assert.equal(loopClock.clearAll(), 1);

  const recursiveClock = createTestClock({ initialTime: 0, maxSteps: 4 });
  function spin() {
    recursiveClock.setTimeout(spin, 0);
  }
  recursiveClock.setTimeout(spin, 0);
  assert.throws(() => recursiveClock.advanceBy(10), {
    name: "RangeError",
    message: "Timer step limit exceeded",
  });
  assert.equal(recursiveClock.nowMs(), 0);

  const errorClock = createTestClock({ initialTime: 100 });
  const observed = [];
  errorClock.setTimeout(() => {
    observed.push(["failing", errorClock.nowMs()]);
    throw new Error("boom");
  }, 20);
  errorClock.setTimeout(() => {
    observed.push(["survivor", errorClock.nowMs()]);
  }, 40);

  assert.throws(() => errorClock.advanceBy(100), { message: "boom" });
  assert.equal(errorClock.nowMs(), 120);
  assert.equal(errorClock.pendingCount(), 1);
  assert.equal(errorClock.advanceBy(80), 1);
  assert.equal(errorClock.nowMs(), 200);
  assert.deepEqual(observed, [
    ["failing", 120],
    ["survivor", 140],
  ]);

  const reentrantClock = createTestClock({ initialTime: 0 });
  reentrantClock.setTimeout(() => {
    assert.throws(() => reentrantClock.advanceBy(10), {
      name: "Error",
      message: "Concurrent clock advancement is not permitted",
    });
    assert.throws(() => reentrantClock.runNext(), {
      name: "Error",
      message: "Concurrent clock advancement is not permitted",
    });
  }, 5);
  assert.equal(reentrantClock.advanceBy(10), 1);
  assert.equal(reentrantClock.nowMs(), 10);

  const asyncClock = createTestClock({ initialTime: 0 });
  const order = [];
  asyncClock.setTimeout(() => {
    order.push("first-timer");
  }, 10);
  const firstAdvance = asyncClock.advanceByAsync(20);
  await assert.rejects(asyncClock.advanceByAsync(5), {
    name: "Error",
    message: "Concurrent clock advancement is not permitted",
  });
  assert.equal(await firstAdvance, 1);
  assert.equal(asyncClock.nowMs(), 20);
  assert.deepEqual(order, ["first-timer"]);
});

test("async advancement interleaves Promise microtasks and drives ActivityReconnect deadlines", async () => {
  const clock = createTestClock({ initialTime: 0 });
  const timeline = [];

  clock.setTimeout(() => {
    timeline.push(`t1:${clock.nowMs()}`);
    Promise.resolve()
      .then(() => Promise.resolve())
      .then(() => {
        timeline.push(`microtask:${clock.nowMs()}`);
        clock.setTimeout(() => {
          timeline.push(`t2-from-microtask:${clock.nowMs()}`);
        }, 30);
      });
  }, 20);

  clock.setTimeout(() => {
    timeline.push(`t3:${clock.nowMs()}`);
  }, 70);

  assert.equal(await clock.advanceByAsync(100), 3);
  assert.equal(clock.nowMs(), 100);
  assert.deepEqual(timeline, ["t1:20", "microtask:20", "t2-from-microtask:50", "t3:70"]);

  let signal;
  const sdk = {
    reconnect(abortSignal) {
      signal = abortSignal;
      return new Promise(() => {});
    },
  };
  const reconnect = new ActivityReconnect(sdk, clock, 5_000);
  const pending = reconnect.reconnect();
  assert.equal(reconnect.state, "reconnecting");

  await clock.advanceByAsync(4_999);
  assert.equal(reconnect.state, "reconnecting");
  assert.equal(signal.aborted, false);

  await clock.advanceByAsync(1);
  await pending;
  assert.equal(reconnect.state, "timed_out");
  assert.equal(signal.aborted, true);
  assert.equal(clock.pendingCount(), 0);

  // Exercise advanceToAsync, runNextAsync and runAllAsync including empty and error paths.
  assert.equal(clock.nowMs(), 5_100);
  const asyncSteps = [];
  assert.equal(await clock.runNextAsync(), false);
  await assert.rejects(clock.advanceToAsync(5_099), {
    name: "RangeError",
    message: "Cannot move test clock backward",
  });
  clock.setTimeout(() => {
    asyncSteps.push(`step-a:${clock.nowMs()}`);
    Promise.resolve().then(() => {
      clock.setTimeout(() => asyncSteps.push(`step-b:${clock.nowMs()}`), 15);
    });
  }, 10);
  assert.equal(await clock.runNextAsync(), true);
  assert.equal(clock.nowMs(), 5_110);
  assert.equal(clock.pendingCount(), 1);
  assert.equal(await clock.runAllAsync(), 1);
  assert.equal(clock.nowMs(), 5_125);
  clock.setTimeout(() => asyncSteps.push(`step-c:${clock.nowMs()}`), 25);
  assert.equal(await clock.advanceToAsync(5_200), 1);
  assert.equal(clock.nowMs(), 5_200);
  assert.deepEqual(asyncSteps, ["step-a:5110", "step-b:5125", "step-c:5150"]);
});

for (const [method, runTimers] of [
  ["advanceByAsync", async (clock) => assert.equal(await clock.advanceByAsync(100), 3)],
  ["advanceToAsync", async (clock) => assert.equal(await clock.advanceToAsync(100), 3)],
  ["runAllAsync", async (clock) => assert.equal(await clock.runAllAsync(), 3)],
  [
    "runNextAsync",
    async (clock) => {
      assert.equal(await clock.runNextAsync(), true);
      assert.equal(clock.nextDueMs(), 15);
      assert.equal(await clock.runNextAsync(), true);
      assert.equal(await clock.runNextAsync(), true);
    },
  ],
]) {
  test(`${method} drains a long Promise chain at the timer's due time`, async () => {
    const clock = createTestClock({ initialTime: 0 });
    const timeline = [];

    clock.setTimeout(async () => {
      timeline.push(["first", clock.nowMs()]);
      for (let turn = 0; turn < 64; turn++) {
        await Promise.resolve();
      }
      timeline.push(["continuation", clock.nowMs()]);
      clock.setTimeout(() => timeline.push(["nested", clock.nowMs()]), 5);
    }, 10);
    clock.setTimeout(() => timeline.push(["peer", clock.nowMs()]), 20);

    await runTimers(clock);

    assert.deepEqual(timeline, [
      ["first", 10],
      ["continuation", 10],
      ["nested", 15],
      ["peer", 20],
    ]);
    assert.equal(clock.pendingCount(), 0);
  });
}

test("ID source produces repeatable contract-valid UUIDs, decimal IDs, prefixed refs and counters", () => {
  const first = createTestIdSource({ seed: 42 });
  const second = createTestIdSource({ seed: 42 });
  const differentSeed = createTestIdSource({ seed: 43 });
  const stringSeedOne = createTestIdSource({ seed: "42" });
  const stringSeedTwo = createTestIdSource({ seed: "42" });

  assert.equal(first.seed, 42);
  assert.equal(first.namespace, "default");
  assert.equal(first.issuedCount(), 0);

  const firstRun = {
    uuids: [first.nextUuid(), first.uuid(), first.nextUuid()],
    decimals: [first.nextDecimalId(), first.decimalId()],
    prefixed: [first.nextPrefixed("board"), first.nextPrefixed("asset")],
  };
  const secondRun = {
    uuids: [second.nextUuid(), second.uuid(), second.nextUuid()],
    decimals: [second.nextDecimalId(), second.decimalId()],
    prefixed: [second.nextPrefixed("board"), second.nextPrefixed("asset")],
  };

  assert.deepEqual(firstRun, secondRun);
  assert.equal(first.issuedCount(), 7);
  assert.equal(new Set(firstRun.uuids).size, 3);
  assert.equal(new Set(firstRun.decimals).size, 2);

  for (const id of firstRun.uuids) {
    assert.equal(id.length, 36);
    assert.match(id, UUID_V4_PATTERN);
  }
  for (const id of firstRun.decimals) {
    assert.match(id, DECIMAL_ID_PATTERN);
    assert.ok(BigInt(id) > BigInt(Number.MAX_SAFE_INTEGER));
    assert.ok(BigInt(id) <= 9_223_372_036_854_775_807n);
  }
  for (const id of firstRun.prefixed) {
    assert.match(id, /^[A-Za-z0-9_-]{1,128}$/);
  }

  assert.notEqual(firstRun.uuids[0], differentSeed.nextUuid());
  assert.notEqual(firstRun.decimals[0], differentSeed.nextDecimalId());
  assert.notEqual(firstRun.prefixed[0], differentSeed.nextPrefixed("board"));

  // Integer seed 42 and string seed "42" must remain domain-separated.
  const stringUuid = stringSeedOne.nextUuid();
  assert.equal(stringUuid, stringSeedTwo.nextUuid());
  assert.notEqual(stringUuid, firstRun.uuids[0]);

  // Scoped child namespaces stay independent of draws from parent or sibling scopes.
  const parentA = createTestIdSource({ seed: 99 });
  const boardsA = parentA.scope("boards");
  const opsA = parentA.scope("operations");
  parentA.nextUuid();
  parentA.nextUuid();
  const boardIdA = boardsA.nextUuid();
  const opIdA = opsA.nextUuid();

  const parentB = createTestIdSource({ seed: 99 });
  const opsB = parentB.scope("operations");
  const boardsB = parentB.scope("boards");
  assert.equal(opsB.nextUuid(), opIdA);
  assert.equal(boardsB.nextUuid(), boardIdA);
  assert.notEqual(boardIdA, opIdA);
  assert.equal(parentB.issuedCount(), 0);

  // Counters emit canonical u64 decimal strings and stop safely without wrapping.
  const counter = first.createCounter({ initial: "0", max: "2" });
  assert.equal(counter.peek(), "0");
  assert.equal(counter.isExhausted(), false);
  assert.equal(counter.next(), "0");
  assert.equal(counter.next(), "1");
  assert.equal(counter.next(), "2");
  assert.equal(counter.isExhausted(), true);
  assert.equal(counter.peek(), undefined);
  assert.throws(() => counter.next(), {
    name: "RangeError",
    message: "Counter exhausted",
  });

  const u64Boundary = createTestCounter({ initial: U64_MAX - 1n });
  const firstU64 = u64Boundary.next();
  const secondU64 = u64Boundary.next();
  assert.match(firstU64, COUNTER_PATTERN);
  assert.match(secondU64, COUNTER_PATTERN);
  assert.equal(secondU64, "18446744073709551615");
  assert.throws(() => u64Boundary.next(), {
    name: "RangeError",
    message: "Counter exhausted",
  });

  // Generated server timestamp, v4 UUIDs and policy counter satisfy server audit schema.
  const auditClock = createTestClock({ initialTime: "2026-11-17T22:45:00.000Z" });
  const policyCounter = first.createCounter({ initial: 1 });
  const parsedAudit = parseAuditEventV1({
    version: 1,
    eventId: first.nextUuid(),
    occurredAt: auditClock.nowIso(),
    actorKind: "user",
    actorRef: first.nextUuid(),
    scope: {
      kind: "board",
      guildRef: first.nextUuid(),
      boardRef: first.nextUuid(),
    },
    action: "grant",
    outcome: "accepted",
    reason: "completed",
    policyGeneration: policyCounter.next(),
    correlationId: first.nextUuid(),
  });
  assert.equal(parsedAudit.ok, true);
});

test("ID source and counter reject invalid inputs and exhaustion without consuming sequence state", () => {
  const poisoned = poisonObjects({ seed: 1 });
  for (const bad of poisoned.values) {
    assert.throws(() => createTestIdSource(bad), { name: "TypeError" });
    assert.throws(() => createTestCounter(bad), { name: "TypeError" });
  }
  assert.equal(poisoned.trapCount(), 0);

  for (const badSourceOptions of [
    { unknown: true },
    { seed: -1 },
    { seed: 1.5 },
    { seed: Number.NaN },
    { seed: "" },
    { seed: "has space" },
    { seed: "x".repeat(129) },
    { seed: true },
    { namespace: "" },
    { namespace: "../escape" },
    { namespace: "-leading" },
    { namespace: "x".repeat(65) },
    { maxIssued: 0 },
    { maxIssued: -5 },
    { maxIssued: 1.5 },
  ]) {
    assert.throws(() => createTestIdSource(badSourceOptions), /Error/);
  }

  for (const badCounterOptions of [
    { unknown: 1 },
    { initial: -1 },
    { initial: -1n },
    { initial: "01" },
    { initial: "+1" },
    { initial: U64_MAX + 1n },
    { initial: 5n, max: 4n },
    { max: U64_MAX + 1n },
  ]) {
    assert.throws(() => createTestCounter(badCounterOptions), /Error/);
  }

  const control = createTestIdSource({ seed: 7, maxIssued: 2 });
  const expectedFirst = control.nextPrefixed("board");
  const expectedSecond = control.nextUuid();

  const subject = createTestIdSource({ seed: 7, maxIssued: 2 });
  for (const badPrefix of [
    "",
    "../board",
    "board/1",
    "board space",
    "-board",
    "board-",
    "x".repeat(49),
    12,
  ]) {
    assert.throws(() => subject.nextPrefixed(badPrefix), { name: "RangeError" });
  }
  for (const badScope of ["", "../sub", "bad/scope", "bad scope", "-sub", "x".repeat(60), null]) {
    assert.throws(() => subject.scope(badScope), { name: "RangeError" });
  }
  assert.equal(subject.issuedCount(), 0);
  assert.equal(subject.nextPrefixed("board"), expectedFirst);
  assert.equal(subject.nextUuid(), expectedSecond);
  assert.equal(subject.remainingCount(), 0);

  for (const exhaustedDraw of [
    () => subject.nextUuid(),
    () => subject.nextDecimalId(),
    () => subject.nextPrefixed("board"),
  ]) {
    assert.throws(exhaustedDraw, {
      name: "RangeError",
      message: "ID source exhausted",
    });
  }
  assert.equal(subject.issuedCount(), 2);
});

test("createTestSupport wires node:test lifecycle cleanup and isolates independent test runs", async (t) => {
  let subtestClock;
  let leakedCallbackFired = false;

  await t.test("subtest schedules timers that auto-clear on completion", (sub) => {
    const { clock, ids, createCounter } = createTestSupport(sub, {
      initialTime: "2026-03-01T00:00:00.000Z",
      seed: 12,
    });
    subtestClock = clock;
    clock.setTimeout(() => {
      leakedCallbackFired = true;
    }, 500);
    clock.setInterval(() => {
      leakedCallbackFired = true;
    }, 250);
    assert.equal(clock.pendingCount(), 2);
    assert.match(ids.nextUuid(), UUID_V4_PATTERN);
    assert.equal(createCounter().next(), "0");
  });

  assert.equal(subtestClock.pendingCount(), 0);
  assert.equal(subtestClock.advanceBy(2_000), 0);
  assert.equal(leakedCallbackFired, false);

  // Standalone usage without a TestContext and nested option forms also work cleanly.
  const standalone = createTestSupport({
    clock: { initialTime: "2026-04-01T00:00:00.000Z" },
    ids: { seed: 12, namespace: "standalone" },
  });
  assert.equal(standalone.clock.nowIso(), "2026-04-01T00:00:00.000Z");
  assert.equal(standalone.ids.namespace, "standalone");

  // Ambiguous duplicate options or invalid hooks fail with zero side effects.
  let hookRegistered = false;
  const fakeContext = {
    after() {
      hookRegistered = true;
    },
  };
  assert.throws(
    () =>
      createTestSupport(fakeContext, {
        initialTime: 0,
        clock: { initialTime: 0 },
      }),
    { name: "TypeError" },
  );
  assert.throws(
    () =>
      createTestSupport(fakeContext, {
        seed: 1,
        ids: { seed: 1 },
      }),
    { name: "TypeError" },
  );
  assert.equal(hookRegistered, false);
});
