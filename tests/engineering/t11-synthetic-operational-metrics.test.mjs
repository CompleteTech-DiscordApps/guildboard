import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createSyntheticOperationalMetricsV1 } from "../../scripts/engineering/t11-synthetic-operational-metrics.mjs";

const recorderUrl = new URL("../../apps/api/src/operational-metric-recorder.ts", import.meta.url);
// Node strips types from the tracked source. Resolve its single build-time extension.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === recorderUrl.href && specifier === "./operational-metrics.js") {
      return nextResolve("./operational-metrics.ts", context);
    }
    return nextResolve(specifier, context);
  },
});
let createRecorder;
try {
  ({ createOperationalMetricRecorderV1: createRecorder } = await import(recorderUrl.href));
} finally {
  hooks.deregister();
}

const startUtc = "2024-02-29T12:00:00Z";
const endUtc = "2024-02-29T12:01:00.000Z";
const interval = { version: 1, startUtc, endUtc };
const gaugeUpdates = [
  ["collaboration", "setActiveSockets", "active_sockets", "items", 3],
  ["collaboration", "setActiveBoards", "active_boards", "items", 2],
  ["collaboration", "setAdmissionDepth", "admission_depth", "items", 4],
  ["collaboration", "setAdmissionCapacity", "admission_capacity", "items", 11],
  ["collaboration", "setOutputDepth", "output_depth", "items", 5],
  ["collaboration", "setOutputCapacity", "output_capacity", "items", 12],
  ["api", "setAdmissionDepth", "admission_depth", "items", 6],
  ["api", "setAdmissionCapacity", "admission_capacity", "items", 13],
  ["host", "setCpuUsed", "cpu_used", "millicores", 7],
  ["host", "setCpuAllocatable", "cpu_allocatable", "millicores", 14],
  ["host", "setResidentMemory", "resident_memory", "bytes", 8],
  ["host", "setAllocatableMemory", "allocatable_memory", "bytes", 15],
  ["host", "setPersistentDiskUsed", "persistent_disk_used", "bytes", 9],
  ["host", "setPersistentDiskUsable", "persistent_disk_usable", "bytes", 16],
  ["persistence", "setDatabaseHealth", "database_health", "boolean", 1],
];

function fixture() {
  return createSyntheticOperationalMetricsV1(createRecorder, startUtc, endUtc);
}

function assertClosed({ producers, collector }) {
  for (const [component, method] of gaugeUpdates) {
    assert.equal(producers[component][method](1), false, `${component}.${method}`);
  }
  for (const [component, producer] of Object.entries(producers)) {
    assert.equal(producer.reportMissing(), false, `${component}.reportMissing`);
  }
  assert.equal(producers.api.recordOperationLatency("success", 100), false);
  assert.equal(collector.collect(), undefined);
  assert.equal(collector.cancel(), false);
}

test("maps each synthetic producer gauge to its declared signal, unit and component", () => {
  const { producers, collector } = fixture();
  const expected = [];
  for (const [component, method, signal, unit, value] of gaugeUpdates) {
    assert.equal(producers[component][method](value), true, `${component}.${method}`);
    expected.push({ ...interval, signal, kind: "gauge", unit, dimensions: { component }, value });
  }

  const { records, accounting } = collector.collect();
  assert.deepEqual(new Set(records), new Set(expected));
  assert.equal(accounting.allocatedSeries, gaugeUpdates.length);
  assert.equal(accounting.acceptedUpdates, gaugeUpdates.length);
  assert.equal(accounting.coverage, "unknown");
});

test("records finite operation outcomes with inclusive cumulative latency buckets", () => {
  const { producers, collector } = fixture();
  const outcomes = [
    "success",
    "dependency_unavailable",
    "saturated",
    "deadline_elapsed",
    "commit_unknown",
    "coverage_unknown",
  ];
  for (const sample of [99, 100, 101, 249, 250, 251]) {
    assert.equal(producers.api.recordOperationLatency("success", sample), true);
  }
  for (const outcome of outcomes.slice(1)) {
    assert.equal(producers.api.recordOperationLatency(outcome, 250), true);
  }

  const { records, accounting } = collector.collect();
  const expected = outcomes.map((outcome) => ({
    ...interval,
    signal: "operation_latency",
    kind: "histogram",
    unit: "milliseconds",
    dimensions: { outcome },
    buckets: [100, 250],
    counts: outcome === "success" ? [2, 5] : [0, 1],
    total: outcome === "success" ? 6 : 1,
  }));
  assert.deepEqual(new Set(records), new Set(expected));
  assert.equal(accounting.allocatedSeries, outcomes.length);
  assert.equal(accounting.coverage, "unknown");
});

test("rejects private labels and invalid measurements without retaining them", () => {
  const { producers, collector } = fixture();
  const { api, collaboration, host, persistence } = producers;
  const uncoercible = {
    [Symbol.toPrimitive]() {
      assert.fail("Invoked a caller-supplied conversion");
    },
  };
  const invalidValues = [-1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1, "4", uncoercible];
  const invalidOutcomes = [
    "synthetic-tenant-17",
    "authorization_denied",
    { outcome: "success", board: "synthetic-board-17" },
    uncoercible,
  ];
  assert.equal(collaboration.setActiveSockets(4), true);
  for (const value of invalidValues) {
    assert.equal(collaboration.setActiveSockets(value), false);
    assert.equal(host.setCpuUsed(value), false);
    assert.equal(api.recordOperationLatency("success", value), false);
  }
  for (const outcome of invalidOutcomes) {
    assert.equal(api.recordOperationLatency(outcome, 90), false);
  }
  assert.equal(persistence.setDatabaseHealth(2), false);
  assert.equal(persistence.setDatabaseHealth(false), false);

  const { records, accounting } = collector.collect();
  assert.deepEqual(records, [
    {
      ...interval,
      signal: "active_sockets",
      kind: "gauge",
      unit: "items",
      dimensions: { component: "collaboration" },
      value: 4,
    },
  ]);
  assert.equal(accounting.allocatedSeries, 1);
  assert.equal(accounting.acceptedUpdates, 1);
  assert.equal(accounting.rejected.invalid, invalidValues.length * 3 + invalidOutcomes.length + 2);
  assert.equal(accounting.lossDetected, true);
});

test("keeps missing prerequisites distinct from measured database health zero", () => {
  const missing = fixture();
  assert.equal(missing.producers.host.setCpuUsed(7), true);
  assert.equal(missing.producers.host.reportMissing(), true);
  assert.equal(missing.producers.persistence.reportMissing(), true);
  const incomplete = missing.collector.collect();
  assert.deepEqual(
    incomplete.records.map(({ signal }) => signal),
    ["cpu_used"],
  );
  assert.equal(incomplete.accounting.reportedMissing, 2);
  assert.equal(incomplete.accounting.lossDetected, true);
  assert.equal(incomplete.accounting.coverage, "unknown");

  const measured = fixture();
  assert.equal(measured.producers.persistence.setDatabaseHealth(0), true);
  const unhealthy = measured.collector.collect();
  assert.deepEqual(unhealthy.records, [
    {
      ...interval,
      signal: "database_health",
      kind: "gauge",
      unit: "boolean",
      dimensions: { component: "persistence" },
      value: 0,
    },
  ]);
  assert.equal(unhealthy.accounting.reportedMissing, 0);
  assert.equal(unhealthy.accounting.lossDetected, false);
  assert.equal(unhealthy.accounting.coverage, "unknown");
});

test("returns distinct frozen producer and collector capabilities", () => {
  const contract = fixture();
  const { producers, collector } = contract;
  const components = ["api", "collaboration", "host", "persistence"];
  assert.deepEqual(Reflect.ownKeys(contract).sort(), ["collector", "producers"]);
  assert.deepEqual(Reflect.ownKeys(producers).sort(), components);
  assert.deepEqual(Reflect.ownKeys(collector).sort(), ["cancel", "collect"]);
  const producerHandles = Object.values(producers);
  assert.equal(new Set([...producerHandles, collector]).size, components.length + 1);
  for (const handle of [contract, producers, collector, ...producerHandles]) {
    assert.ok(Object.isFrozen(handle));
  }
  for (const [component, producer] of Object.entries(producers)) {
    const methods = gaugeUpdates
      .filter(([owner]) => owner === component)
      .map(([, method]) => method);
    methods.push("reportMissing");
    if (component === "api") methods.push("recordOperationLatency");
    assert.deepEqual(Reflect.ownKeys(producer).sort(), methods.sort());
    assert.equal("collect" in producer, false);
    assert.equal("cancel" in producer, false);
  }
});

test("rejects malformed intervals and missing recorders", () => {
  for (const [start, end] of [
    [endUtc, startUtc],
    [startUtc, startUtc],
    ["2024-02-30T12:00:00Z", endUtc],
    [startUtc, "2024-02-29T12:01:00+00:00"],
    [undefined, endUtc],
  ]) {
    assert.equal(createSyntheticOperationalMetricsV1(createRecorder, start, end), undefined);
  }
  assert.equal(createSyntheticOperationalMetricsV1(undefined, startUtc, endUtc), undefined);
  assert.equal(
    createSyntheticOperationalMetricsV1(() => undefined, startUtc, endUtc),
    undefined,
  );
});

test("hands off one deeply frozen synthetic snapshot and rejects late updates", () => {
  const contract = fixture();
  assert.equal(contract.producers.api.recordOperationLatency("success", 100), true);
  const snapshot = contract.collector.collect();
  const { records, accounting, thresholds } = snapshot;
  const [histogram] = records;
  const snapshotFields = ["accounting", "records", "scope", "thresholds"];
  assert.deepEqual(Reflect.ownKeys(snapshot).sort(), snapshotFields);
  assert.equal(snapshot.scope, "synthetic");
  assert.deepEqual(thresholds, {
    status: "illustrative",
    durableReceiptP95Ms: 100,
    durableReceiptP99Ms: 250,
    cpuUsedPercent: 60,
    residentMemoryPercent: 70,
    persistentDiskUsedPercent: 70,
  });
  for (const value of [
    snapshot,
    thresholds,
    records,
    histogram,
    histogram.dimensions,
    histogram.buckets,
    histogram.counts,
    accounting,
    accounting.rejected,
  ]) {
    assert.ok(Object.isFrozen(value));
  }
  assert.throws(() => records.push(histogram), TypeError);
  assertClosed(contract);
  assert.deepEqual(histogram.counts, [1, 1]);
  assert.equal(accounting.acceptedUpdates, 1);
  assert.equal(accounting.reportedMissing, 0);
});

test("cancellation discards pending data and isolates the next interval", () => {
  const contract = fixture();
  assert.equal(contract.producers.collaboration.setActiveSockets(3), true);
  assert.equal(contract.producers.api.reportMissing(), true);
  assert.equal(contract.collector.cancel(), true);
  assertClosed(contract);

  const next = createSyntheticOperationalMetricsV1(createRecorder, endUtc, "2024-02-29T12:02:00Z");
  const { records, accounting } = next.collector.collect();
  assert.deepEqual(records, []);
  assert.equal(accounting.acceptedUpdates, 0);
  assert.equal(accounting.reportedMissing, 0);
  assert.equal(accounting.coverage, "unknown");
});
