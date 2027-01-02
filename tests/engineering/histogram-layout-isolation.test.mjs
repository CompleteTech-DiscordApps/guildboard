import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const recorderUrl = new URL("../../apps/api/src/operational-metric-recorder.ts", import.meta.url);
const metricsUrl = new URL("../../apps/api/src/operational-metrics.ts", import.meta.url);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === recorderUrl.href && specifier === "./operational-metrics.js") {
      return nextResolve("./operational-metrics.ts", context);
    }
    return nextResolve(specifier, context);
  },
});

let createRecorder;
let createParser;
try {
  ({ createOperationalMetricRecorderV1: createRecorder } = await import(recorderUrl.href));
  ({ createOperationalMetricParserV1: createParser } = await import(metricsUrl.href));
} finally {
  hooks.deregister();
}

const interval = {
  version: 1,
  startUtc: "2024-02-29T12:00:00Z",
  endUtc: "2024-02-29T12:01:00.000Z",
};

test("keeps mixed histogram layouts isolated per signal and edit cohort", () => {
  const approvedBuckets = {
    operation_latency: [100, 250, 500],
    edit_latency: [1_000, 2_500, 5_000],
  };
  const recorder = createRecorder(interval.startUtc, interval.endUtc, approvedBuckets);
  const parser = createParser(approvedBuckets);
  assert.ok(recorder);
  assert.ok(parser);

  assert.equal(recorder.observe("operation_latency", { outcome: "success" }, 100), true);
  assert.equal(recorder.observe("operation_latency", { outcome: "success" }, 250), true);
  assert.equal(recorder.observe("operation_latency", { outcome: "success" }, 501), true);

  assert.equal(recorder.observe("edit_latency", { outcome: "success", cohort: "solo" }, 1_000), true);
  assert.equal(recorder.observe("edit_latency", { outcome: "success", cohort: "solo" }, 5_000), true);
  assert.equal(recorder.observe("edit_latency", { outcome: "success", cohort: "solo" }, 5_001), true);
  assert.equal(
    recorder.observe("edit_latency", { outcome: "success", cohort: "collaborative" }, 2_500),
    true,
  );
  assert.equal(
    recorder.observe("edit_latency", { outcome: "success", cohort: "collaborative" }, 5_001),
    true,
  );

  const snapshot = recorder.snapshot();
  assert.equal(recorder.status().allocatedSeries, 3);
  assert.deepEqual(snapshot, [
    {
      ...interval,
      signal: "operation_latency",
      kind: "histogram",
      unit: "milliseconds",
      dimensions: { outcome: "success" },
      buckets: [100, 250, 500],
      counts: [1, 2, 2],
      total: 3,
    },
    {
      ...interval,
      signal: "edit_latency",
      kind: "histogram",
      unit: "milliseconds",
      dimensions: { outcome: "success", cohort: "solo" },
      buckets: [1_000, 2_500, 5_000],
      counts: [1, 1, 2],
      total: 3,
    },
    {
      ...interval,
      signal: "edit_latency",
      kind: "histogram",
      unit: "milliseconds",
      dimensions: { outcome: "success", cohort: "collaborative" },
      buckets: [1_000, 2_500, 5_000],
      counts: [0, 1, 1],
      total: 2,
    },
  ]);
  for (const record of snapshot) assert.ok(parser(record));

  const swappedOperation = { ...snapshot[0], buckets: [...snapshot[1].buckets] };
  const swappedEdit = { ...snapshot[1], buckets: [...snapshot[0].buckets] };
  assert.deepEqual(swappedOperation.counts, snapshot[0].counts);
  assert.deepEqual(swappedEdit.counts, snapshot[1].counts);
  assert.equal(parser(swappedOperation), undefined);
  assert.equal(parser(swappedEdit), undefined);

  for (const record of snapshot) assert.ok(parser(record));
});
