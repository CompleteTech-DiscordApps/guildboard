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
const { createOperationalMetricParserV1: factory, OPERATIONAL_METRICS_V1: registry } = await import(
  pathToFileURL(path.join(output, "operational-metrics.js"))
);
const record = {
  version: 1,
  startUtc: "2024-01-01T00:00:00Z",
  endUtc: "2024-01-01T00:00:01Z",
  signal: "operation_latency",
  kind: "histogram",
  unit: "milliseconds",
  dimensions: { outcome: "success" },
  buckets: [0, 10],
  counts: [0, 1],
  total: 2,
};

test("registry matches the independently specified kinds, units and label domains", () => {
  const journey =
    "success invalid_input authorization_denied dependency_unavailable saturated deadline_elapsed coverage_unknown".split(
      " ",
    );
  const edit = [...journey, "commit_unknown"];
  const probe = "success dependency_unavailable deadline_elapsed coverage_unknown".split(" ");
  const operation =
    "success dependency_unavailable saturated deadline_elapsed commit_unknown coverage_unknown".split(
      " ",
    );
  const backup =
    "success dependency_unavailable deadline_elapsed coverage_unknown interrupted integrity_failed".split(
      " ",
    );
  const expected = {};
  const add = (names, kind, unit, dimensions) => {
    for (const name of names.split(" ")) expected[name] = { kind, unit, dimensions };
  };
  add("board_open_outcome", "counter", "items", {
    outcome: journey,
    cohort: ["cold", "warm", "unknown"],
  });
  add("edit_outcome", "counter", "items", {
    outcome: edit,
    cohort: ["solo", "collaborative", "unknown"],
  });
  add("reconnect_outcome", "counter", "items", { outcome: journey });
  add("probe_outcome", "counter", "items", { outcome: probe });
  add("backup_job_outcome", "counter", "items", { outcome: backup });
  add("operation_latency", "histogram", "milliseconds", { outcome: operation });
  add("board_open_latency", "histogram", "milliseconds", {
    outcome: journey,
    cohort: ["cold", "warm", "unknown"],
  });
  add("edit_latency", "histogram", "milliseconds", {
    outcome: edit,
    cohort: ["solo", "collaborative", "unknown"],
  });
  add("reconnect_latency", "histogram", "milliseconds", { outcome: journey });
  add("probe_latency", "histogram", "milliseconds", { outcome: probe });
  add("active_sockets active_boards output_depth output_capacity", "gauge", "items", {
    component: ["collaboration"],
  });
  add("admission_depth admission_capacity", "gauge", "items", {
    component: ["api", "collaboration"],
  });
  add("cpu_used cpu_allocatable", "gauge", "millicores", { component: ["host"] });
  add(
    "resident_memory allocatable_memory persistent_disk_used persistent_disk_usable",
    "gauge",
    "bytes",
    { component: ["host"] },
  );
  add("database_health", "gauge", "boolean", { component: ["persistence"] });
  add("verified_recovery_point_age", "gauge", "milliseconds", { component: ["recovery"] });
  assert.deepEqual(Object.keys(registry).sort(), Object.keys(expected).sort());
  for (const [name, definition] of Object.entries(expected)) {
    assert.deepEqual(
      {
        kind: registry[name].kind,
        unit: registry[name].unit,
        dimensions: registry[name].dimensions,
      },
      definition,
      name,
    );
    assert.equal(registry[name].maxFiniteBuckets, definition.kind === "histogram" ? 32 : 0, name);
  }
});

test("rejects hostile nested shapes without executing hooks or mutating inputs", () => {
  let calls = 0;
  const trap = () => {
    calls++;
    throw new Error("untrusted hook");
  };
  const parse = factory({ operation_latency: [0, 10] });
  const configs = [
    Object.defineProperty({}, "operation_latency", { enumerable: true, get: trap }),
    { operation_latency: new Proxy([0, 10], { get: trap }) },
    { operation_latency: Object.assign([0, 10], { extra: 1 }) },
  ];
  for (const config of configs) assert.equal(factory(config), undefined);
  const invalid = [
    { ...record, dimensions: new Proxy(record.dimensions, { ownKeys: trap }) },
    {
      ...record,
      dimensions: Object.defineProperty({}, "outcome", { enumerable: true, get: trap }),
    },
    { ...record, buckets: Object.assign([0, 10], { extra: 1 }) },
    { ...record, counts: Object.defineProperty([0, 1], "1", { enumerable: true, get: trap }) },
    { ...record, total: { valueOf: trap } },
  ];
  for (const input of invalid) assert.equal(parse(input), undefined);
  assert.equal(calls, 0);
  assert.deepEqual(parse(record), record);
  assert.deepEqual(record.buckets, [0, 10]);
  assert.deepEqual(record.counts, [0, 1]);
});

test("parser isolation and retries survive interleaved rejection and caller mutation", async () => {
  const bounds = [0, 10];
  const first = factory({ operation_latency: bounds });
  const second = factory({ operation_latency: [1, 11] });
  bounds[1] = 11;
  const other = { ...record, buckets: [1, 11] };
  const results = await Promise.all(
    Array.from({ length: 100 }, (_, i) =>
      Promise.resolve().then(() => {
        if (i % 2) {
          assert.equal(first(other), undefined);
          return second(other);
        }
        assert.equal(second(record), undefined);
        return first(record);
      }),
    ),
  );
  for (let i = 0; i < results.length; i++) assert.deepEqual(results[i], i % 2 ? other : record);
  assert.deepEqual(first(record), record);
});

test("layout and record edge cases fail closed and valid retries remain usable", () => {
  const parse = factory({ operation_latency: [0, Number.MAX_SAFE_INTEGER] });
  const valid = {
    ...record,
    buckets: [0, Number.MAX_SAFE_INTEGER],
    counts: [0, Number.MAX_SAFE_INTEGER],
    total: Number.MAX_SAFE_INTEGER,
  };
  assert.deepEqual(parse(valid), valid);
  for (const patch of [
    { buckets: [] },
    { counts: [] },
    { total: -1 },
    { total: Infinity },
    { counts: [0, Number.MAX_SAFE_INTEGER + 1] },
    { buckets: [0, Number.MAX_SAFE_INTEGER + 1] },
    { startUtc: "2024-01-01T00:00:00.00Z" },
    { endUtc: "2024-01-01T00:00:00.000Z" },
    { endUtc: "2024-01-01T00:00:60Z" },
  ])
    assert.equal(parse({ ...valid, ...patch }), undefined);
  assert.deepEqual(parse(valid), valid);
  const nullPrototype = Object.assign(Object.create(null), valid, {
    dimensions: Object.assign(Object.create(null), valid.dimensions),
  });
  assert.deepEqual(parse(nullPrototype), valid);
});
