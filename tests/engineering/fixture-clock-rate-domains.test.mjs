import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createTestClockRateDomains } from "../support/fixture-clock-rate-domains.mjs";

function fixture(clients) {
  const timeline = createTestClock({ initialTime: 10_000, initialMonotonicMs: 0 });
  return { timeline, domains: createTestClockRateDomains({ timeline, clients }) };
}

test("client clocks derive from absolute timeline elapsed time across advance chunking", () => {
  const direct = fixture([{ id: "fast", offsetMs: 7, rateNumerator: 5, rateDenominator: 4 }]);
  const chunked = fixture([{ id: "fast", offsetMs: 7, rateNumerator: 5, rateDenominator: 4 }]);

  direct.timeline.advanceBy(101);
  for (const amount of [1, 20, 3, 40, 37]) chunked.timeline.advanceBy(amount);

  assert.equal(direct.domains.nowMs("fast"), 10_133);
  assert.equal(chunked.domains.nowMs("fast"), direct.domains.nowMs("fast"));
});

test("rational rate rounds the complete elapsed product down at integer boundaries", () => {
  const { timeline, domains } = fixture([
    { id: "thirds", rateNumerator: 1, rateDenominator: 3 },
    { id: "two-thirds", rateNumerator: 2, rateDenominator: 3 },
  ]);

  timeline.advanceBy(1);
  assert.equal(domains.nowMs("thirds"), 10_000);
  assert.equal(domains.nowMs("two-thirds"), 10_000);
  timeline.advanceBy(1);
  assert.equal(domains.nowMs("thirds"), 10_000);
  assert.equal(domains.nowMs("two-thirds"), 10_001);
  timeline.advanceBy(1);
  assert.equal(domains.nowMs("thirds"), 10_001);
  assert.equal(domains.nowMs("two-thirds"), 10_002);
});

test("opposite constant drift separates client time while sharing one timeline", () => {
  const { timeline, domains } = fixture([
    { id: "ahead", rateNumerator: 3, rateDenominator: 2 },
    { id: "behind", rateNumerator: 1, rateDenominator: 2 },
  ]);

  timeline.advanceBy(20);
  assert.deepEqual(domains.ids(), ["ahead", "behind"]);
  assert.equal(domains.nowMs("ahead"), 10_030);
  assert.equal(domains.nowMs("behind"), 10_010);
  assert.equal(timeline.nowMs(), 10_020);
});

test("a delayed client attaches from its own attachment baseline", () => {
  const { timeline, domains } = fixture([{ id: "early" }]);
  timeline.advanceBy(100);
  domains.attach({ id: "late", offsetMs: -5, rateNumerator: 2, rateDenominator: 1 });
  assert.equal(domains.nowMs("late"), 10_095);

  timeline.advanceBy(10);
  assert.equal(domains.nowMs("late"), 10_115);
  assert.equal(domains.nowMs("early"), 10_110);
});

test("unavailable server time and out-of-range client arithmetic fail closed", () => {
  const { timeline, domains } = fixture([{ id: "normal" }]);
  timeline.setAvailable(false);
  assert.throws(() => domains.nowMs("normal"), { name: "RangeError" });
  timeline.setAvailable(true);

  const nearMaximum = fixture([
    {
      id: "overflow",
      offsetMs: new Date("9999-12-31T23:59:59.999Z").getTime() - 10_000,
      rateNumerator: 2,
      rateDenominator: 1,
    },
  ]);
  nearMaximum.timeline.advanceBy(1);
  assert.throws(() => nearMaximum.domains.nowMs("overflow"), { name: "RangeError" });
});

test("two local clocks can disagree about event order without changing the shared schedule", () => {
  const { timeline, domains } = fixture([
    { id: "one", offsetMs: 100, rateNumerator: 1, rateDenominator: 1 },
    { id: "two", offsetMs: -100, rateNumerator: 1, rateDenominator: 1 },
  ]);
  const schedule = [];
  timeline.setTimeout(() => {
    schedule.push(["first", timeline.nowMs(), domains.client("one").nowMs()]);
  }, 10);
  timeline.setTimeout(() => {
    schedule.push(["second", timeline.nowMs(), domains.client("two").nowMs()]);
  }, 20);

  timeline.advanceBy(20);

  assert.deepEqual(schedule, [["first", 10_010, 10_110], ["second", 10_020, 9_920]]);
  assert.ok(schedule[1][2] < schedule[0][2], "client timestamps reverse the scheduled event order");
  assert.equal(timeline.pendingCount(), 0);
});
