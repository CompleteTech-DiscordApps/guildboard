import assert from "node:assert/strict";
import { test } from "node:test";
import { OPERATIONAL_METRICS_V1 } from "../../apps/api/src/operational-metrics.ts";
import {
  checkedAdd,
  createSeriesBudgetReport,
} from "../../scripts/engineering/t11-series-budget.mjs";

const layouts = {
  operation_latency: [25, 50, 100],
  board_open_latency: [50, 100, 250],
  edit_latency: [10, 25, 50],
  reconnect_latency: [25, 50, 100],
  probe_latency: [10, 25, 50],
};

test("enumerates the actual registry and independently checks every declared product", () => {
  const report = createSeriesBudgetReport(OPERATIONAL_METRICS_V1, layouts);
  assert.equal(report.status, "complete");
  assert.equal(report.logicalSeries, 140);
  assert.deepEqual(report.byKind, { counter: 62, gauge: 16, histogram: 62 });
  assert.equal(report.materializedCounters, 326);
  assert.deepEqual(report.missingLayouts, []);
  for (const [signal, definition] of Object.entries(OPERATIONAL_METRICS_V1)) {
    const row = report.signals.find((entry) => entry.signal === signal);
    const product = Object.values(definition.dimensions).reduce(
      (n, domain) => n * domain.length,
      1,
    );
    assert.equal(row.logicalSeries, product, signal);
    assert.equal(row.declaredSeriesUpperBound, product, signal);
    if (definition.kind === "histogram") {
      assert.equal(row.cumulativeBucketCounters, product * layouts[signal].length);
      assert.equal(row.totalCounters, product);
      assert.equal(row.materializedCounters, product * (layouts[signal].length + 1));
    }
  }
  assert.ok(Object.isFrozen(report) && Object.isFrozen(report.signals));
});

test("reports omitted histogram layouts as unknown cost, never zero cost", () => {
  const report = createSeriesBudgetReport(OPERATIONAL_METRICS_V1, {});
  assert.equal(report.status, "incomplete_layouts");
  assert.equal(report.materializedCounters, null);
  assert.deepEqual(report.missingLayouts, [
    "operation_latency",
    "board_open_latency",
    "edit_latency",
    "reconnect_latency",
    "probe_latency",
  ]);
  for (const signal of report.missingLayouts) {
    const row = report.signals.find((entry) => entry.signal === signal);
    assert.equal(row.materializedCounters, null);
    assert.equal(row.cumulativeBucketCounters, null);
    assert.equal(row.totalCounters, null);
  }
});

test("rejects duplicate dimension values and a declared product that does not match", () => {
  assert.throws(
    () =>
      createSeriesBudgetReport(
        { sample: { kind: "counter", dimensions: { outcome: ["ok", "ok"] }, seriesUpperBound: 2 } },
        {},
      ),
    /duplicate dimension value/,
  );
  assert.throws(
    () =>
      createSeriesBudgetReport(
        {
          sample: {
            kind: "counter",
            dimensions: { outcome: ["ok", "failed"] },
            seriesUpperBound: 3,
          },
        },
        {},
      ),
    /series upper bound mismatch/,
  );
});

test("empty finite domains produce a zero product and require a matching declaration", () => {
  const report = createSeriesBudgetReport(
    { sample: { kind: "counter", dimensions: { outcome: [] }, seriesUpperBound: 0 } },
    {},
  );
  assert.equal(report.logicalSeries, 0);
  assert.equal(report.signals[0].logicalSeries, 0);
  assert.throws(
    () =>
      createSeriesBudgetReport(
        { sample: { kind: "counter", dimensions: { outcome: [] }, seriesUpperBound: 1 } },
        {},
      ),
    /series upper bound mismatch/,
  );
});

test("rejects unsafe aggregate addition and excessive or malformed histogram layouts", () => {
  assert.throws(
    () => checkedAdd(Number.MAX_SAFE_INTEGER, 1, "synthetic total"),
    /unsafe aggregate/,
  );
  const histogram = {
    sample: {
      kind: "histogram",
      maxFiniteBuckets: 2,
      dimensions: { outcome: ["ok"] },
      seriesUpperBound: 1,
    },
  };
  assert.throws(
    () => createSeriesBudgetReport(histogram, { sample: [1, 2, 3] }),
    /invalid histogram layout/,
  );
  assert.throws(
    () => createSeriesBudgetReport(histogram, { sample: [2, 1] }),
    /invalid histogram layout/,
  );
});
