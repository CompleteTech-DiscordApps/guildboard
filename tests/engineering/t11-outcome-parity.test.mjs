import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { evaluateOutcomeParityV1 } from "../../scripts/engineering/t11-outcome-parity.mjs";

const recorderUrl = new URL("../../apps/api/src/operational-metric-recorder.ts", import.meta.url);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === recorderUrl.href && specifier === "./operational-metrics.js") {
      return nextResolve("./operational-metrics.ts", context);
    }
    return nextResolve(specifier);
  },
});
let createRecorder;
try {
  ({ createOperationalMetricRecorderV1: createRecorder } = await import(recorderUrl.href));
} finally {
  hooks.deregister();
}

const start = "2024-02-29T12:00:00Z";
const end = "2024-02-29T12:01:00.000Z";
const buckets = {
  board_open_latency: [10, 20],
  edit_latency: [10, 20],
  reconnect_latency: [10, 20],
  probe_latency: [10, 20],
};
const timed = [
  { outcomeSignal: "board_open_outcome", dimensions: { outcome: "success", cohort: "warm" } },
  { outcomeSignal: "edit_outcome", dimensions: { outcome: "success", cohort: "solo" } },
  { outcomeSignal: "reconnect_outcome", dimensions: { outcome: "success" } },
  { outcomeSignal: "probe_outcome", dimensions: { outcome: "success" } },
];

function snapshot(setup = (r) => r) {
  const recorder = createRecorder(start, end, buckets);
  setup(recorder);
  return {
    startUtc: start,
    endUtc: end,
    records: recorder.snapshot(),
    accounting: recorder.status(),
  };
}

const row = (signal, dimensions, value = 0) => ({
  version: 1,
  startUtc: start,
  endUtc: end,
  signal,
  kind: signal.endsWith("_latency") ? "histogram" : "counter",
  unit: signal.endsWith("_latency") ? "milliseconds" : "items",
  dimensions,
  ...(signal.endsWith("_latency")
    ? { buckets: buckets[signal], counts: [value, value], total: value }
    : { value }),
});

test("pairs actual recorder outcomes and latency totals across all four journeys", () => {
  const result = evaluateOutcomeParityV1(
    [
      snapshot((r) => {
        r.increment("board_open_outcome", { outcome: "success", cohort: "warm" }, 2);
        r.observe("board_open_latency", { outcome: "success", cohort: "warm" }, 10, 2);
        r.increment("edit_outcome", { outcome: "success", cohort: "solo" }, 1);
        r.observe("edit_latency", { outcome: "success", cohort: "solo" }, 20);
        r.increment("reconnect_outcome", { outcome: "success" });
        r.observe("reconnect_latency", { outcome: "success" }, 11);
        r.increment("probe_outcome", { outcome: "success" });
        r.observe("probe_latency", { outcome: "success" }, 12);
      }),
    ],
    timed,
  );
  assert.equal(result.intervals.length, 1);
  assert.deepEqual(result.intervals[0].missingTimings, []);
  assert.deepEqual(result.intervals[0].excessObservations, []);
  assert.deepEqual(result.intervals[0].unpairedSeries, []);
  assert.equal(result.intervals[0].incompleteCoverage.incomplete, true);
});

test("mutated detached snapshots report missing and excess timing independently", () => {
  const actual = snapshot((r) => {
    r.increment("board_open_outcome", { outcome: "success", cohort: "warm" }, 3);
    r.observe("board_open_latency", { outcome: "success", cohort: "warm" }, 10, 2);
  });
  const detached = {
    records: actual.records.map((record) => ({
      ...record,
      dimensions: { ...record.dimensions },
      ...(record.counts ? { counts: [...record.counts], buckets: [...record.buckets] } : {}),
    })),
    accounting: {
      ...actual.accounting,
      coverage: "complete",
      lossDetected: false,
      reportedMissing: 0,
    },
  };
  const result = evaluateOutcomeParityV1([detached], timed);
  assert.deepEqual(result.intervals[0].missingTimings, [
    { signal: "board_open_outcome", dimensions: { outcome: "success", cohort: "warm" }, count: 1 },
  ]);
  assert.deepEqual(result.intervals[0].excessObservations, []);
  assert.equal(result.intervals[0].incompleteCoverage.incomplete, false);

  detached.records[0] = row("board_open_outcome", { outcome: "success", cohort: "warm" }, 1);
  detached.records[1] = row("board_open_latency", { outcome: "success", cohort: "warm" }, 2);
  const excess = evaluateOutcomeParityV1([detached], timed).intervals[0];
  assert.deepEqual(excess.missingTimings, []);
  assert.deepEqual(excess.excessObservations, [
    { signal: "board_open_latency", dimensions: { outcome: "success", cohort: "warm" }, count: 1 },
  ]);
});

test("cohort differences cannot compensate and explicit untimed outcomes are allowed", () => {
  const value = {
    records: [
      row("board_open_outcome", { outcome: "success", cohort: "cold" }, 2),
      row("board_open_latency", { outcome: "success", cohort: "warm" }, 2),
    ],
    accounting: {
      coverage: "complete",
      lossDetected: false,
      reportedMissing: 0,
      accountingSaturated: false,
    },
  };
  const result = evaluateOutcomeParityV1(
    [value],
    [
      ...timed,
      { outcomeSignal: "board_open_outcome", dimensions: { outcome: "success", cohort: "cold" } },
    ],
  ).intervals[0];
  assert.deepEqual(result.missingTimings, [
    { signal: "board_open_outcome", dimensions: { outcome: "success", cohort: "cold" }, count: 2 },
  ]);
  assert.deepEqual(result.excessObservations, [
    { signal: "board_open_latency", dimensions: { outcome: "success", cohort: "warm" }, count: 2 },
  ]);
  const noTiming = evaluateOutcomeParityV1([value], []).intervals[0];
  assert.deepEqual(noTiming.missingTimings, []);
  assert.equal(noTiming.excessObservations.length, 1);
});

test("unpaired series and recorder loss stay distinct from parity counts", () => {
  const value = snapshot((r) => {
    r.increment("probe_outcome", { outcome: "success" }, 2);
    r.observe("edit_latency", { outcome: "success", cohort: "solo" }, 10);
    r.reportMissing();
  });
  const interval = evaluateOutcomeParityV1([value], timed).intervals[0];
  assert.deepEqual(interval.unpairedSeries, [
    {
      signal: "edit_latency",
      dimensions: { outcome: "success", cohort: "solo" },
      counterpart: "edit_outcome",
    },
    { signal: "probe_outcome", dimensions: { outcome: "success" }, counterpart: "probe_latency" },
  ]);
  assert.deepEqual(interval.missingTimings, [
    { signal: "probe_outcome", dimensions: { outcome: "success" }, count: 2 },
  ]);
  assert.equal(interval.incompleteCoverage.incomplete, true);
  assert.equal(interval.incompleteCoverage.reportedMissing, 1);
});

test("empty recorder intervals retain loss coverage and do not discard later intervals", () => {
  const emptyLost = snapshot((r) => r.reportMissing(2));
  const populated = snapshot((r) => {
    r.increment("probe_outcome", { outcome: "success" });
    r.observe("probe_latency", { outcome: "success" }, 10);
  });
  const result = evaluateOutcomeParityV1([emptyLost, populated], timed);
  assert.equal(result.intervals.length, 2);
  assert.deepEqual(result.intervals[0].missingTimings, []);
  assert.equal(result.intervals[0].incompleteCoverage.incomplete, true);
  assert.equal(result.intervals[0].incompleteCoverage.reportedMissing, 2);
  assert.deepEqual(result.intervals[1].missingTimings, []);
});

test("rejects incomplete or malformed loss accounting", () => {
  const value = snapshot();
  assert.equal(
    evaluateOutcomeParityV1([{ ...value, accounting: { coverage: "complete" } }], timed),
    undefined,
  );
  assert.equal(
    evaluateOutcomeParityV1(
      [{ ...value, accounting: { ...value.accounting, reportedMissing: -1 } }],
      timed,
    ),
    undefined,
  );
});

test("rejects duplicate series rows, incompatible windows, and invalid timing inventory", () => {
  const base = row("probe_outcome", { outcome: "success" }, 1);
  const duplicate = { records: [base, { ...base }], accounting: { coverage: "unknown" } };
  assert.equal(evaluateOutcomeParityV1([duplicate], timed), undefined);
  const mismatched = {
    records: [
      base,
      { ...row("probe_latency", { outcome: "success" }, 1), endUtc: "2024-02-29T12:02:00Z" },
    ],
    accounting: { coverage: "unknown" },
  };
  assert.equal(evaluateOutcomeParityV1([mismatched], timed), undefined);
  assert.equal(
    evaluateOutcomeParityV1([snapshot()], [{ outcomeSignal: "not_registered", dimensions: {} }]),
    undefined,
  );
});
