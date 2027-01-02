import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const output = mkdtempSync(
  path.join(process.env.ENGINEERING_TEST_TMP || os.tmpdir(), "gb-metric-roundtrip-"),
);
after(() => rmSync(output, { recursive: true, force: true }));
writeFileSync(path.join(output, "package.json"), '{"type":"module"}');
for (const name of ["operational-metrics", "operational-metric-recorder"]) {
  const source = readFileSync(`apps/api/src/${name}.ts`, "utf8").replaceAll(
    '"./operational-metrics.js"',
    '"./operational-metrics.ts"',
  );
  writeFileSync(path.join(output, `${name}.ts`), source);
}

const moduleUrl = (name) => pathToFileURL(path.join(output, name));
const { createOperationalMetricRecorderV1 } = await import(moduleUrl("operational-metric-recorder.ts"));
const { OPERATIONAL_METRICS_V1, createOperationalMetricParserV1 } = await import(
  moduleUrl("operational-metrics.ts"),
);

const startUtc = "2024-02-29T12:00:00Z";
const endUtc = "2024-02-29T12:05:00.000Z";
const buckets = Object.fromEntries(
  Object.entries(OPERATIONAL_METRICS_V1)
    .filter(([, definition]) => definition.kind === "histogram")
    .map(([name]) => [name, [0, 5, 20]]),
);

function tuples(dimensions) {
  return Object.entries(dimensions).reduce(
    (all, [key, values]) => all.flatMap((entry) => values.map((value) => ({ ...entry, [key]: value }))),
    [{}],
  );
}

function reversed(record) {
  return Object.fromEntries(Object.entries(record).reverse());
}

test("all registry signals round-trip from the public recorder through JSON and the parser", () => {
  const recorder = createOperationalMetricRecorderV1(startUtc, endUtc, buckets);
  const expected = [];

  for (const [signal, definition] of Object.entries(OPERATIONAL_METRICS_V1)) {
    for (const dimensions of tuples(definition.dimensions)) {
      const header = {
        version: 1,
        startUtc,
        endUtc,
        signal,
        unit: definition.unit,
        kind: definition.kind,
        dimensions,
      };
      if (definition.kind === "counter") {
        assert.equal(recorder.increment(signal, dimensions, 2), true, signal);
        assert.equal(recorder.increment(signal, reversed(dimensions), 3), true, signal);
        expected.push({ ...header, value: 5 });
      } else if (definition.kind === "gauge") {
        const replacement = definition.unit === "boolean" ? 0 : 2;
        assert.equal(recorder.setGauge(signal, dimensions, definition.unit === "boolean" ? 1 : 8), true, signal);
        assert.equal(recorder.setGauge(signal, reversed(dimensions), replacement), true, signal);
        expected.push({ ...header, value: replacement });
      } else {
        const samples = [0, 5, 6, 20, 21];
        for (const sample of samples) assert.equal(recorder.observe(signal, dimensions, sample), true, signal);
        expected.push({ ...header, buckets: [0, 5, 20], counts: [1, 2, 4], total: 5 });
      }
    }
  }

  const exported = recorder.snapshot();
  const serialized = JSON.parse(JSON.stringify(exported));
  const parse = createOperationalMetricParserV1(buckets);
  const parsed = serialized.map((record) => parse(record));
  assert.ok(parsed.every((record) => record !== undefined));
  assert.deepEqual(parsed, expected);
  assert.equal(parsed.length, Object.keys(OPERATIONAL_METRICS_V1).reduce(
    (total, signal) => total + OPERATIONAL_METRICS_V1[signal].seriesUpperBound,
    0,
  ));

  const incompatibleBuckets = { ...buckets, operation_latency: [0, 6, 20] };
  const incompatibleParse = createOperationalMetricParserV1(incompatibleBuckets);
  for (const record of serialized) {
    assert.equal(
      incompatibleParse(record) !== undefined,
      record.signal !== "operation_latency",
      record.signal,
    );
  }

  const priorParsed = structuredClone(parsed);
  const priorExport = JSON.stringify(exported);
  const mutated = structuredClone(serialized);
  const counter = mutated.find((record) => record.kind === "counter");
  counter.value = 7;
  assert.equal(parse(counter).value, 7);
  assert.deepEqual(parsed, priorParsed);
  assert.equal(JSON.stringify(recorder.snapshot()), priorExport);
});
