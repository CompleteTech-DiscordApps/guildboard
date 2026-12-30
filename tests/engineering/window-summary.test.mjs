import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeSyntheticMetricWindowsV1 as summarize } from "../../scripts/engineering/t11-synthetic-window-summary.mjs";

const profileId = "trial-a";
const t0 = "2026-12-29T00:00:00.000Z";
const t1 = "2026-12-29T00:05:00.000Z";
const t2 = "2026-12-29T00:10:00.000Z";
const operation = { outcome: "success" };
const warm = { outcome: "success", cohort: "warm" };
const clean = () => ({
  coverage: "unknown",
  lossDetected: false,
  accountingSaturated: false,
  rejected: { invalid: 0, disabled: 0, capacity: 0, overflow: 0 },
});
const window = (startUtc, endUtc, records, accounting = clean(), id = profileId) => ({
  profileId: id,
  startUtc,
  endUtc,
  records,
  accounting,
});
const counter = (startUtc, endUtc, dimensions, value) => ({
  version: 1,
  startUtc,
  endUtc,
  signal: "board_open_outcome",
  unit: "items",
  kind: "counter",
  dimensions,
  value,
});
const histogram = (startUtc, endUtc, buckets, counts, total, dimensions = operation) => ({
  version: 1,
  startUtc,
  endUtc,
  signal: "operation_latency",
  unit: "milliseconds",
  kind: "histogram",
  dimensions,
  buckets,
  counts,
  total,
});
const gauge = (startUtc, endUtc, value) => ({
  version: 1,
  startUtc,
  endUtc,
  signal: "active_sockets",
  unit: "items",
  kind: "gauge",
  dimensions: { component: "collaboration" },
  value,
});

test("combines adjacent counter and cumulative histogram intervals, including above-last observations", () => {
  const first = window(t0, t1, [counter(t0, t1, warm, 2), histogram(t0, t1, [0, 10], [1, 3], 5)]);
  const second = window(t1, t2, [counter(t1, t2, warm, 4), histogram(t1, t2, [0, 10], [2, 4], 7)]);
  const result = summarize(profileId, [first, second]);
  assert.equal(result.coverage, "complete");
  assert.equal(result.startUtc, t0);
  assert.equal(result.endUtc, t2);
  assert.equal(result.records.length, 2);
  assert.equal(result.records.find((record) => record.kind === "counter").value, 6);
  const combined = result.records.find((record) => record.kind === "histogram");
  assert.deepEqual(combined.counts, [3, 7]);
  assert.equal(combined.total, 12);
});

test("rejects reversed, overlapping, and profile-mismatched intervals", () => {
  const a = window(t0, t1, []);
  const b = window(t1, t2, []);
  assert.equal(summarize(profileId, [b, a]), undefined);
  assert.equal(summarize(profileId, [a, window(t0, t2, [])]), undefined);
  assert.equal(summarize(profileId, [a, window(t1, t2, [], clean(), "other-trial")]), undefined);
});

test("keeps different cohort tuples as distinct counter series", () => {
  const result = summarize(profileId, [
    window(t0, t1, [counter(t0, t1, { outcome: "success", cohort: "warm" }, 2)]),
    window(t1, t2, [counter(t1, t2, { outcome: "success", cohort: "cold" }, 5)]),
  ]);
  assert.equal(result.coverage, "complete");
  assert.deepEqual(
    result.records.map(({ dimensions, value }) => [dimensions.cohort, value]).sort(),
    [["cold", 5], ["warm", 2]],
  );
});

test("preserves each gauge observation with its interval timestamp", () => {
  const result = summarize(profileId, [
    window(t0, t1, [gauge(t0, t1, 3)]),
    window(t1, t2, [gauge(t1, t2, 8)]),
  ]);
  assert.equal(result.coverage, "complete");
  const observations = result.records.find((record) => record.kind === "gauge").observations;
  assert.deepEqual(observations.map(({ startUtc, endUtc, value }) => [startUtc, endUtc, value]), [
    [t0, t1, 3],
    [t1, t2, 8],
  ]);
});

test("marks gaps and recorder accounting loss incomplete", () => {
  const lost = clean();
  lost.lossDetected = true;
  const gap = summarize(profileId, [window(t0, t1, []), window(t2, "2026-12-29T00:15:00.000Z", [])]);
  assert.equal(gap.coverage, "incomplete");
  assert.ok(gap.gaps.length > 0);
  const loss = summarize(profileId, [window(t0, t1, [], lost)]);
  assert.equal(loss.coverage, "incomplete");
  assert.ok(loss.issues.length > 0);
});

test("does not combine inconsistent histogram bucket layouts", () => {
  const result = summarize(profileId, [
    window(t0, t1, [histogram(t0, t1, [0, 10], [1, 2], 3)]),
    window(t1, t2, [histogram(t1, t2, [0, 20], [1, 2], 3)]),
  ]);
  assert.equal(result.coverage, "incomplete");
  assert.ok(result.issues.length > 0);
});

test("reports safe-integer overflow without a misleading complete summary", () => {
  const maximum = Number.MAX_SAFE_INTEGER;
  const result = summarize(profileId, [
    window(t0, t1, [counter(t0, t1, warm, maximum)]),
    window(t1, t2, [counter(t1, t2, warm, 1)]),
  ]);
  assert.equal(result.coverage, "incomplete");
  assert.ok(result.issues.length > 0);
});

test("returns detached frozen results", () => {
  const source = counter(t0, t1, warm, 2);
  const input = window(t0, t1, [source]);
  const result = summarize(profileId, [input]);
  source.dimensions.cohort = "cold";
  source.value = 9;
  input.records.push(counter(t0, t1, warm, 1));
  assert.equal(result.records[0].value, 2);
  assert.equal(result.records[0].dimensions.cohort, "warm");
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.records));
  assert.ok(Object.isFrozen(result.records[0]));
  assert.ok(Object.isFrozen(result.records[0].dimensions));
});

test("treats a missing sparse counter series as zero updates", () => {
  const result = summarize(profileId, [
    window(t0, t1, [counter(t0, t1, warm, 2)]),
    window(t1, t2, []),
  ]);
  assert.equal(result.coverage, "complete");
  assert.equal(result.records[0].value, 2);
});

test("flags malformed record timestamps and unsafe histogram counts", () => {
  const wrongInterval = counter(t0, t2, warm, 2);
  const timestampResult = summarize(profileId, [window(t0, t1, [wrongInterval])]);
  assert.equal(timestampResult.coverage, "incomplete");
  assert.ok(timestampResult.issues.length > 0);

  const unsafe = histogram(t0, t1, [0, 10], [Number.MAX_SAFE_INTEGER + 1, 2], 2);
  const countResult = summarize(profileId, [window(t0, t1, [unsafe])]);
  assert.equal(countResult.coverage, "incomplete");
  assert.ok(countResult.issues.length > 0);
});
