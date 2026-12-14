import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createSyntheticOperationalMetricsV1 } from "../../scripts/engineering/t11-synthetic-operational-metrics.mjs";
import { createSyntheticCapacityPolicyFixtureV1 } from "../../scripts/engineering/t11-synthetic-capacity-policy.mjs";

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

function capacityFixture(minimum = 1) {
  return createSyntheticCapacityPolicyFixtureV1(createRecorder, startUtc, minimum);
}

function fillCapacityWindow(
  producers,
  { cpu = [59, 100], memory = [69, 100], disk = [69, 100], latencies = [100] } = {},
) {
  for (const [method, value] of [
    ["setCpuUsed", cpu[0]],
    ["setCpuAllocatable", cpu[1]],
    ["setResidentMemory", memory[0]],
    ["setAllocatableMemory", memory[1]],
    ["setPersistentDiskUsed", disk[0]],
    ["setPersistentDiskUsable", disk[1]],
  ])
    assert.equal(producers.host[method](value), true);
  for (const latency of latencies) {
    assert.equal(producers.api.recordOperationLatency("success", latency), true);
  }
}

function assertDeepFrozen(value) {
  if (value === null || typeof value !== "object") return;
  assert.ok(Object.isFrozen(value));
  for (const child of Object.values(value)) assertDeepFrozen(child);
}

test("capacity policy uses two contiguous synthetic windows and immutable evidence", () => {
  const contract = capacityFixture();
  assert.deepEqual(Object.keys(contract).sort(), ["collector", "producers"]);
  assert.deepEqual(Object.keys(contract.producers).sort(), ["first", "second"]);
  for (const window of Object.values(contract.producers)) {
    assert.ok(Object.isFrozen(window));
    fillCapacityWindow(window);
  }
  assert.equal(contract.producers.first.collaboration.setOutputDepth(99), true);
  assert.equal(contract.producers.first.persistence.setDatabaseHealth(0), true);
  const result = contract.collector.collect();
  assert.deepEqual(Object.keys(result).sort(), ["assessment", "coverage", "scope", "windows"]);
  assert.equal(result.scope, "synthetic");
  assert.equal(result.coverage, "unknown");
  assert.deepEqual(result.assessment, { status: "no_candidate", breachesByWindow: [[], []] });
  assert.equal(result.windows.length, 2);
  assert.deepEqual(
    result.windows.map((window) => window.records[0].startUtc),
    ["2024-02-29T12:00:00.000Z", "2024-02-29T12:05:00.000Z"],
  );
  assert.deepEqual(
    result.windows.map((window) => window.records[0].endUtc),
    ["2024-02-29T12:05:00.000Z", "2024-02-29T12:10:00.000Z"],
  );
  assert.equal(result.windows[0].thresholds.status, "illustrative");
  assert.ok(
    result.windows[0].records.some(
      ({ signal, value }) => signal === "output_depth" && value === 99,
    ),
  );
  assert.ok(
    result.windows[0].records.some(
      ({ signal, value }) => signal === "database_health" && value === 0,
    ),
  );
  assertDeepFrozen(contract);
  assertDeepFrozen(result);
  assert.throws(() => result.assessment.breachesByWindow[0].push("cpu_used"), TypeError);
  assertClosed({ producers: contract.producers.first, collector: contract.collector });
  assertClosed({ producers: contract.producers.second, collector: contract.collector });
});

test("capacity requires the same breach in both evaluable windows, with ordered indicators", () => {
  const both = capacityFixture(100);
  fillCapacityWindow(both.producers.first, {
    cpu: [60, 100],
    memory: [70, 100],
    disk: [70, 100],
    latencies: [...Array(94).fill(100), ...Array(4).fill(250), ...Array(2).fill(251)],
  });
  fillCapacityWindow(both.producers.second, { cpu: [60, 100], latencies: Array(100).fill(100) });
  assert.deepEqual(both.collector.collect().assessment, {
    status: "capacity_candidate",
    breachesByWindow: [
      [
        "durable_receipt_p95",
        "durable_receipt_p99",
        "cpu_used",
        "resident_memory",
        "persistent_disk_used",
      ],
      ["cpu_used"],
    ],
  });

  const different = capacityFixture();
  fillCapacityWindow(different.producers.first, { cpu: [60, 100] });
  fillCapacityWindow(different.producers.second, { memory: [70, 100] });
  assert.deepEqual(different.collector.collect().assessment, {
    status: "no_candidate",
    breachesByWindow: [["cpu_used"], ["resident_memory"]],
  });

  const one = capacityFixture();
  fillCapacityWindow(one.producers.first, { disk: [70, 100] });
  fillCapacityWindow(one.producers.second);
  assert.deepEqual(one.collector.collect().assessment, {
    status: "no_candidate",
    breachesByWindow: [["persistent_disk_used"], []],
  });
});

test("latency thresholds are inclusive at 100 and 250 ms and independent", () => {
  const equal = capacityFixture(100);
  fillCapacityWindow(equal.producers.first, {
    latencies: [...Array(95).fill(100), ...Array(4).fill(250), 251],
  });
  fillCapacityWindow(equal.producers.second, {
    latencies: [...Array(94).fill(100), ...Array(6).fill(250)],
  });
  assert.deepEqual(equal.collector.collect().assessment, {
    status: "no_candidate",
    breachesByWindow: [[], ["durable_receipt_p95"]],
  });
  const independent = capacityFixture(100);
  fillCapacityWindow(independent.producers.first, {
    latencies: [...Array(98).fill(100), 251, 251],
  });
  fillCapacityWindow(independent.producers.second, { latencies: [...Array(99).fill(100), 251] });
  assert.deepEqual(independent.collector.collect().assessment, {
    status: "no_candidate",
    breachesByWindow: [["durable_receipt_p99"], []],
  });
});

test("missing, zero, rejected and insufficient inputs do not establish capacity", () => {
  for (const alter of [
    (p) => p.host.setCpuAllocatable(0),
    (p) => p.host.setAllocatableMemory(0),
    (p) => p.host.setPersistentDiskUsable(0),
    (p) => p.host.reportMissing(),
    (p) => p.host.setCpuUsed(-1),
  ]) {
    const contract = capacityFixture();
    fillCapacityWindow(contract.producers.first, { cpu: [60, 100] });
    fillCapacityWindow(contract.producers.second, { cpu: [60, 100] });
    alter(contract.producers.first);
    assert.deepEqual(contract.collector.collect().assessment, {
      status: "insufficient_evidence",
      breachesByWindow: [null, ["cpu_used"]],
    });
  }
  for (const first of [
    () => {}, // no gauges or success latency
    (p) => fillCapacityWindow(p, { latencies: [] }),
    (p) => fillCapacityWindow(p, { latencies: [100] }),
  ]) {
    const contract = capacityFixture(2);
    first(contract.producers.first);
    fillCapacityWindow(contract.producers.second, { latencies: [100, 100] });
    assert.deepEqual(contract.collector.collect().assessment, {
      status: "insufficient_evidence",
      breachesByWindow: [null, []],
    });
  }
});

test("capacity fixture validates configuration and cancellation closes both windows", () => {
  for (const start of [
    undefined,
    "2024-02-30T12:00:00Z",
    "2024-02-29T12:01:00Z",
    "2024-02-29T12:00:00+00:00",
  ]) {
    assert.equal(createSyntheticCapacityPolicyFixtureV1(createRecorder, start, 1), undefined);
  }
  for (const minimum of [undefined, 0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1, "1"]) {
    assert.equal(
      createSyntheticCapacityPolicyFixtureV1(createRecorder, startUtc, minimum),
      undefined,
    );
  }
  assert.equal(createSyntheticCapacityPolicyFixtureV1(undefined, startUtc, 1), undefined);
  assert.equal(
    createSyntheticCapacityPolicyFixtureV1(() => undefined, startUtc, 1),
    undefined,
  );
  const contract = capacityFixture();
  fillCapacityWindow(contract.producers.first);
  assert.equal(contract.collector.cancel(), true);
  assertClosed({ producers: contract.producers.first, collector: contract.collector });
  assertClosed({ producers: contract.producers.second, collector: contract.collector });
});

test("capacity collection failure closes both windows and produces no handoff", () => {
  const snapshotFailure = new Error("synthetic snapshot failure");
  const recorderWithFailure = (begin, end, buckets) => {
    const recorder = createRecorder(begin, end, buckets);
    return begin === "2024-02-29T12:00:00.000Z"
      ? {
          ...recorder,
          snapshot: () => {
            throw snapshotFailure;
          },
        }
      : recorder;
  };
  const contract = createSyntheticCapacityPolicyFixtureV1(recorderWithFailure, startUtc, 1);
  fillCapacityWindow(contract.producers.first);
  fillCapacityWindow(contract.producers.second);
  assert.throws(
    () => contract.collector.collect(),
    (error) => error === snapshotFailure,
  );
  assertClosed({ producers: contract.producers.first, collector: contract.collector });
  assertClosed({ producers: contract.producers.second, collector: contract.collector });
});
