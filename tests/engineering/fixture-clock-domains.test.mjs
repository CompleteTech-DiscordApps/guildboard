import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_EPOCH_MS } from "../support/clock.mjs";
import { createFixtureClockDomains } from "../support/fixture-clock-domains.mjs";

test("observer UTC offsets can jump across midnight while elapsed time stays shared", () => {
  const domains = createFixtureClockDomains({
    initialTime: "2026-12-31T23:59:59.900Z",
    observers: [
      { id: "west", offsetMs: -500 },
      { id: "east", offsetMs: 250 },
    ],
  });
  const west = domains.observer("west");
  const east = domains.observer("east");

  assert.equal(west.nowIso(), "2026-12-31T23:59:59.400Z");
  assert.equal(east.nowIso(), "2027-01-01T00:00:00.150Z");
  west.adjustOffsetBy(1_000);
  assert.equal(west.nowIso(), "2027-01-01T00:00:00.400Z");

  domains.advanceBy(100);
  assert.equal(west.nowIso(), "2027-01-01T00:00:00.500Z");
  assert.equal(east.nowIso(), "2027-01-01T00:00:00.250Z");
  assert.equal(west.monotonicMs(), east.monotonicMs());
  assert.equal(domains.monotonicMs(), 100);
});

test("backward UTC correction and missing UTC do not move a pending monotonic deadline", () => {
  const domains = createFixtureClockDomains({
    initialTime: "2026-03-01T00:00:00.000Z",
    observers: [{ id: "a" }, { id: "b" }],
  });
  const a = domains.observer("a");
  const b = domains.observer("b");
  const fired = [];
  domains.setTimeout(() => fired.push(["due", domains.monotonicMs()]), 100);

  a.adjustOffsetBy(-10_000);
  assert.equal(a.nowIso(), "2026-02-28T23:59:50.000Z");
  a.setAvailable(false);
  assert.deepEqual(a.sample(), { observerId: "a", utcMs: null, monotonicMs: 0 });
  assert.throws(() => a.nowMs(), /Observer UTC unavailable/);
  domains.advanceBy(40);
  a.setAvailable(true);
  assert.equal(a.nowIso(), "2026-02-28T23:59:50.040Z");
  assert.equal(b.nowIso(), "2026-03-01T00:00:00.040Z");
  assert.deepEqual(fired, []);

  domains.advanceBy(60);
  assert.deepEqual(fired, [["due", 100]]);
  assert.equal(domains.monotonicMs(), 100);
});

test("paired samples preserve observer identity when UTC timestamps are identical", () => {
  const domains = createFixtureClockDomains({
    initialTime: "2026-08-10T12:00:00.000Z",
    observers: [{ id: "left" }, { id: "right", offsetMs: 0 }],
  });

  assert.deepEqual(domains.samplePair("left", "right"), [
    { observerId: "left", utcMs: Date.parse("2026-08-10T12:00:00.000Z"), monotonicMs: 0 },
    { observerId: "right", utcMs: Date.parse("2026-08-10T12:00:00.000Z"), monotonicMs: 0 },
  ]);
});

test("overflow and cancellation are bounded and deterministic", () => {
  const domains = createFixtureClockDomains({
    initialTime: "2026-01-01T00:00:00.000Z",
    observers: [{ id: "a" }, { id: "b" }],
  });
  const a = domains.observer("a");
  const fired = [];
  const cancelled = domains.setTimeout(() => fired.push("cancelled"), 10);
  domains.setTimeout(() => fired.push("kept"), 20);

  assert.throws(() => a.setOffsetMs(Number.MAX_SAFE_INTEGER), RangeError);
  assert.throws(() => a.adjustOffsetBy(Number.MAX_SAFE_INTEGER), RangeError);
  assert.equal(a.offsetMs(), 0);
  assert.equal(domains.pendingCount(), 2);
  assert.equal(domains.nextDueMs(), Date.parse("2026-01-01T00:00:00.010Z"));

  domains.clearTimeout(cancelled);
  assert.equal(domains.advanceBy(20), 1);
  assert.deepEqual(fired, ["kept"]);
  assert.equal(domains.pendingCount(), 0);

  const edge = createFixtureClockDomains({
    initialTime: MAX_EPOCH_MS - 1,
    observers: [{ id: "edge" }, { id: "peer" }],
  });
  edge.setTimeout(() => fired.push("edge"), 1);
  assert.throws(() => edge.advanceBy(2), RangeError);
  assert.equal(edge.monotonicMs(), 0);
  assert.equal(edge.pendingCount(), 1);
  assert.equal(edge.advanceBy(1), 1);
  assert.equal(fired.at(-1), "edge");
});

test("invalid observer adjustments leave every observer and timer order unchanged", () => {
  const domains = createFixtureClockDomains({
    initialTime: "2026-04-01T00:00:00.000Z",
    observers: [
      { id: "a", offsetMs: 100 },
      { id: "b", offsetMs: -100 },
      { id: "c", offsetMs: 0 },
    ],
  });
  const a = domains.observer("a");
  const b = domains.observer("b");
  const c = domains.observer("c");
  const events = [];
  domains.setTimeout(() => events.push("first"), 25);
  domains.setTimeout(() => events.push("second"), 25);
  const before = [a.sample(), b.sample(), c.sample()];
  const beforeDeadline = domains.nextDueMs();

  assert.throws(() => a.setOffsetMs(-Date.parse("2026-04-01T00:00:00.000Z") - 1), RangeError);
  assert.throws(() => b.adjustOffsetBy(Number.MAX_SAFE_INTEGER), RangeError);
  assert.deepEqual([a.sample(), b.sample(), c.sample()], before);
  assert.equal(domains.nextDueMs(), beforeDeadline);
  assert.equal(domains.pendingCount(), 2);

  domains.advanceBy(25);
  assert.deepEqual(events, ["first", "second"]);
});

test("invalid observer identities and availability changes fail without altering fixture state", () => {
  assert.throws(
    () => createFixtureClockDomains({ observers: [{ id: "same" }, { id: "same" }] }),
    /duplicate/,
  );
  assert.throws(() => createFixtureClockDomains({ observers: [{ id: "only" }] }), /two/);

  const domains = createFixtureClockDomains();
  const a = domains.observer("observer-a");
  assert.throws(() => a.setAvailable("no"), TypeError);
  assert.equal(a.isAvailable(), true);
  assert.deepEqual(domains.observerIds(), ["observer-a", "observer-b"]);
});

test("async advancement keeps observer samples paired with the shared timer timeline", async () => {
  const domains = createFixtureClockDomains({
    initialTime: "2026-05-01T00:00:00.000Z",
    observers: [{ id: "a", offsetMs: 500 }, { id: "b", offsetMs: -500 }],
  });
  const events = [];
  domains.setTimeout(() => events.push(domains.samplePair("a", "b")), 15);

  assert.equal(await domains.advanceToAsync("2026-05-01T00:00:00.020Z"), 1);
  assert.equal(domains.monotonicMs(), 20);
  assert.deepEqual(events, [[
    {
      observerId: "a",
      utcMs: Date.parse("2026-05-01T00:00:00.515Z"),
      monotonicMs: 15,
    },
    {
      observerId: "b",
      utcMs: Date.parse("2026-04-30T23:59:59.515Z"),
      monotonicMs: 15,
    },
  ]]);
});
