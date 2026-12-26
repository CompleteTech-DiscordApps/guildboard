import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const output = mkdtempSync(
  path.join(process.env.ENGINEERING_TEST_TMP || os.tmpdir(), "gb-verify-metrics-"),
);
after(() => rmSync(output, { recursive: true, force: true }));
writeFileSync(path.join(output, "package.json"), '{"type":"module"}');
const build = spawnSync(
  process.execPath,
  ["node_modules/typescript/lib/tsc.js", "-p", "apps/api/tsconfig.json", "--outDir", output],
  { encoding: "utf8" },
);
assert.equal(build.status, 0, build.stderr + build.stdout);
const { createOperationalMetricRecorderV1: create } = await import(
  pathToFileURL(path.join(output, "operational-metric-recorder.js"))
);

const start = "2026-12-26T00:00:00Z";
const end = "2026-12-26T00:01:00Z";
const labels = { outcome: "success" };
const max = Number.MAX_SAFE_INTEGER;

test("each refusal preserves all records and changes only its accounting", () => {
  const r = create(start, end, { operation_latency: [10] }, 2);
  assert.ok(r.increment("probe_outcome", labels, max));
  assert.ok(r.observe("operation_latency", labels, 10, max));
  const records = r.snapshot();
  const cases = [
    ["invalid", () => r.increment("probe_outcome", { outcome: "private" })],
    ["disabled", () => r.observe("probe_latency", labels, 1)],
    ["capacity", () => r.setGauge("active_sockets", { component: "collaboration" }, 1)],
    ["overflow", () => r.increment("probe_outcome", labels)],
    ["overflow", () => r.observe("operation_latency", labels, 11)],
  ];
  for (const [reason, attempt] of cases) {
    const before = r.status();
    assert.equal(attempt(), false);
    assert.deepEqual(r.snapshot(), records);
    assert.deepEqual(r.status(), {
      ...before,
      lossDetected: true,
      rejected: { ...before.rejected, [reason]: before.rejected[reason] + 1 },
    });
  }
  assert.ok(r.increment("probe_outcome", labels, 0));
  assert.deepEqual(r.snapshot(), records);
  assert.equal(r.status().lossDetected, true);
});

test("layout and series limits accept their boundaries and reject malformed extremes", () => {
  const bounds = Array.from({ length: 32 }, (_, i) => i);
  const r = create(start, end, { operation_latency: bounds }, 1);
  assert.ok(r);
  assert.ok(r.observe("operation_latency", labels, 31));
  assert.deepEqual(r.snapshot()[0].counts, [...Array(31).fill(0), 1]);
  assert.equal(create(start, end, { operation_latency: [...bounds, 32] }), undefined);
  assert.equal(create(start, end, { operation_latency: [0, max] }, max), undefined);
  for (const limit of [NaN, -Infinity, max + 1, null]) {
    assert.equal(create(start, end, {}, limit), undefined);
  }
  const sparse = [0, 1];
  delete sparse[0];
  assert.equal(create(start, end, { operation_latency: sparse }), undefined);
});

test("interleaved callers and retries are separate calls, with detached interim snapshots", async () => {
  const r = create(start, end, { operation_latency: [5, 10] });
  const interim = [];
  await Promise.all(
    Array.from({ length: 50 }, (_, i) =>
      Promise.resolve().then(() => {
        assert.ok(r.increment("probe_outcome", labels));
        assert.ok(r.observe("operation_latency", labels, i % 2 ? 5 : 11));
        if (i === 24) interim.push(r.snapshot());
      }),
    ),
  );
  const [counter, histogram] = r.snapshot();
  assert.equal(counter.value, 50);
  assert.deepEqual(histogram.counts, [25, 25]);
  assert.equal(histogram.total, 50);
  assert.equal(interim[0][0].value, 25);
  assert.equal(interim[0][1].total, 25);
  assert.equal(r.status().acceptedUpdates, 100);
  // Retrying an already accepted call is another observation, not deduplication.
  assert.ok(r.increment("probe_outcome", labels));
  assert.equal(r.snapshot()[0].value, 51);
});

test("a new recorder after interruption has no inherited data or loss accounting", () => {
  const previous = create(start, end);
  assert.ok(previous.increment("probe_outcome", labels));
  assert.ok(previous.reportMissing(3));
  const replacement = create(start, end);
  assert.deepEqual(replacement.snapshot(), []);
  assert.equal(replacement.status().acceptedUpdates, 0);
  assert.equal(replacement.status().reportedMissing, 0);
  assert.equal(replacement.status().lossDetected, false);
  assert.equal(replacement.status().coverage, "unknown");
  assert.ok(replacement.increment("probe_outcome", labels));
  assert.equal(replacement.snapshot()[0].value, 1);
  assert.equal(previous.snapshot()[0].value, 1);
});
