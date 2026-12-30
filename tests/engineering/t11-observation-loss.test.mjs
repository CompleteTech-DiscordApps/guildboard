import assert from "node:assert/strict";
import { test } from "node:test";
import { reconcileT11ObservationLossV1 as reconcile } from "../../scripts/engineering/t11-observation-loss.mjs";

const id = (n) => n.toString(16).padStart(32, "0");
const start = "2026-12-29T10:00:00Z";
const end = "2026-12-29T10:05:00Z";
const expected = (n, component = "api", outcome = "admitted", safety = false) =>
  ({ id: id(n), component, outcome, safety });
const delivery = (n, component = "api") => ({ id: id(n), component });
const counters = (
  {
    admitted = 0,
    sampled = 0,
    rejected = 0,
    delivered = 0,
    saturated = 0,
    deliveryUnknown = false,
  } = {},
) => ({ admitted, sampled, rejected, delivered, saturated, deliveryUnknown });
const base = (items, deliveries, accounting) => ({
  startUtc: start, endUtc: end, expected: items, deliveries, accounting,
});

test("a complete interval accounts for required observations and intentional ordinary sampling", () => {
  const report = reconcile(base(
    [expected(1), expected(2, "api", "sampled"), expected(3, "probe", "admitted", true)],
    [delivery(1), delivery(3, "probe")],
    {
      api: counters({ admitted: 1, sampled: 1, delivered: 1 }),
      probe: counters({ admitted: 1, delivered: 1 }),
    },
  ));
  assert.deepEqual(report, {
    coverage: "complete", reasons: [],
    counts: { expected: 3, admitted: 2, sampled: 1, rejected: 0, delivered: 2 },
  });
});

test("outage loss remains visible on both sides of a reporting-window boundary", () => {
  const first = reconcile(base(
    [expected(10), expected(11)], [delivery(10)],
    { api: counters({ admitted: 2, delivered: 1, deliveryUnknown: true }) },
  ));
  const second = reconcile({
    ...base([expected(12)], [], { api: counters({ admitted: 1, delivered: 0, deliveryUnknown: true }) }),
    startUtc: end, endUtc: "2026-12-29T10:10:00Z",
  });
  assert.equal(first.coverage, "unknown");
  assert.ok(first.reasons.includes("missing_delivery"));
  assert.ok(first.reasons.includes("unknown_delivery"));
  assert.equal(second.coverage, "unknown");
  assert.ok(second.reasons.includes("missing_delivery"));
});

test("a retry delivered twice is reported as a duplicate without exposing its identity", () => {
  const report = reconcile(base(
    [expected(20)], [delivery(20), delivery(20)],
    { api: counters({ admitted: 1, delivered: 2 }) },
  ));
  assert.equal(report.coverage, "unknown");
  assert.deepEqual(report.reasons, ["duplicate_delivery"]);
  assert.equal(JSON.stringify(report).includes(id(20)), false);
});

test("a missing safety observation cannot be offset by an unrelated extra delivery", () => {
  const report = reconcile(base(
    [expected(30, "probe", "admitted", true)], [delivery(31, "probe")],
    { probe: counters({ admitted: 1, delivered: 1 }) },
  ));
  assert.equal(report.coverage, "unknown");
  assert.ok(report.reasons.includes("missing_delivery"));
  assert.ok(report.reasons.includes("unexpected_delivery"));
});

test("saturation, malformed counters and unsafe safety sampling remain unknown", () => {
  const saturated = reconcile(base(
    [expected(40)], [delivery(40)],
    { api: counters({ admitted: 1, delivered: 1, saturated: 1 }) },
  ));
  assert.ok(saturated.reasons.includes("saturation"));
  const malformed = reconcile(base(
    [expected(41)], [delivery(41)],
    { api: counters({ admitted: "1", delivered: 1 }) },
  ));
  assert.deepEqual(malformed.reasons, ["invalid_counter"]);
  const safety = reconcile(base(
    [expected(42, "probe", "sampled", true)], [],
    { probe: counters({ sampled: 1 }) },
  ));
  assert.ok(safety.reasons.includes("safety_sampling"));
});

test("invalid windows and caller-controlled accessors fail closed without running them", () => {
  const bad = base([], [], {});
  bad.endUtc = "not-a-time";
  assert.deepEqual(reconcile(bad).reasons, ["invalid_input"]);
  const accessor = Object.defineProperty({}, "startUtc", {
    enumerable: true,
    get() { assert.fail("input accessor ran"); },
  });
  assert.deepEqual(reconcile(accessor).reasons, ["invalid_input"]);
  const proxy = new Proxy({}, { ownKeys() { throw new Error("opaque"); } });
  assert.deepEqual(reconcile(proxy).reasons, ["invalid_input"]);
});
