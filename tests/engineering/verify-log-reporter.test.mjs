import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const output = mkdtempSync(
  path.join(process.env.ENGINEERING_TEST_TMP || os.tmpdir(), "gb-verify-"),
);
after(() => rmSync(output, { recursive: true, force: true }));
writeFileSync(path.join(output, "package.json"), '{"type":"module"}');
const build = spawnSync(
  process.execPath,
  ["node_modules/typescript/lib/tsc.js", "-p", "apps/api/tsconfig.json", "--outDir", output],
  { encoding: "utf8" },
);
assert.equal(build.status, 0, build.stderr + build.stdout);
const { createOperationalLogReporter } = await import(
  pathToFileURL(path.join(output, "operational-log-reporter.js"))
);
const sample = {
  schema_version: 1,
  utc: "2026-11-17T12:00:00Z",
  component: "api",
  event: "journey",
  outcome: "success",
};
const scope = () => ({ journey: {}, board: {}, session: {}, startedAt: 10 });
const make = (sink, options = {}) =>
  createOperationalLogReporter({
    boundary: { maxCorrelations: 1, correlationTtlMs: 100, monotonicNow: () => 10 },
    capacity: 2,
    counterLimit: 100,
    sink,
    ...options,
  });
function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("capacity failure preserves first correlation identity for retry and original deadline", async () => {
  let now = 10;
  const records = [];
  const logs = make((record) => records.push(record), {
    boundary: { maxCorrelations: 1, correlationTtlMs: 100, monotonicNow: () => now },
  });
  const first = scope();
  assert.equal(logs.issueCorrelation(first), "available");
  now = 20;
  const retry = { ...scope(), startedAt: now };
  assert.equal(logs.issueCorrelation(retry), "coverage_unknown");
  now = 110;
  assert.equal(logs.issueCorrelation({ ...retry, board: {} }), "coverage_unknown");
  assert.equal(logs.issueCorrelation(retry), "available");
  assert.equal(logs.report(sample, retry), "queued");
  now = 119;
  assert.equal(logs.issueCorrelation(retry), "available");
  assert.equal(logs.report(sample, retry), "queued");
  assert.equal((await logs.flush(1000)).outcome, "drained");
  assert.equal(typeof records[0].correlation, "string");
  assert.notEqual(records[0].correlation, "");
  assert.equal(records[0].correlation, records[1].correlation);
  now = 120;
  assert.equal(logs.report(sample, retry), "coverage_unknown");
  assert.equal(logs.issueCorrelation(retry), "coverage_unknown");
  assert.equal(logs.snapshot().counts.lost, 4);
  assert.equal(logs.snapshot().coverage, "unknown");
});

test("closed submissions do not inspect hostile inputs or invoke the sink", async () => {
  let effects = 0;
  const trap = () => {
    effects++;
    throw new Error("private");
  };
  const logs = make(trap, {
    boundary: { maxCorrelations: 1, correlationTtlMs: 100, monotonicNow: trap },
  });
  await logs.close(1000);
  const hostile = new Proxy(
    {},
    { get: trap, ownKeys: trap, getPrototypeOf: trap, getOwnPropertyDescriptor: trap },
  );
  assert.equal(logs.report(hostile, hostile), "closed");
  assert.equal(logs.reportError(hostile, hostile), "closed");
  assert.equal(logs.issueCorrelation(hostile), "coverage_unknown");
  await turn();
  assert.equal(effects, 0);
  assert.deepEqual(logs.snapshot().counts, { rejected: 2, saturated: 0, lost: 3, delivered: 0 });
  assert.deepEqual(logs.snapshot().classes, []);
});

test("first pending flush owns cancellation; close shares it and seals admission", async () => {
  const gate = deferred();
  const first = new AbortController();
  const second = new AbortController();
  let calls = 0;
  const logs = make(() => {
    calls++;
    return gate.promise;
  });
  assert.equal(logs.report(sample), "queued");
  await turn();
  const pending = logs.flush(1000, first.signal);
  assert.equal(logs.close(1000, second.signal), pending);
  second.abort();
  assert.equal(logs.report(sample), "closed");
  assert.equal(logs.snapshot().inFlight, 1);
  first.abort();
  const result = await pending;
  assert.equal(result.outcome, "interrupted");
  assert.equal(result.observation.counts.lost, 2);
  gate.resolve();
  await turn();
  assert.equal(calls, 1);
  assert.equal(logs.snapshot().counts.delivered, 0);
});

test("saturated classifications and snapshots remain isolated across later delivery", async () => {
  const gate = deferred();
  const records = [];
  const logs = make(
    (record) => {
      records.push(record);
      return gate.promise;
    },
    { capacity: 1 },
  );
  assert.equal(logs.report(sample), "queued");
  await turn();
  assert.equal(
    logs.reportError({ ...sample, component: "bot", outcome: "authorization_denied" }),
    "saturated",
  );
  const before = logs.snapshot();
  assert.deepEqual(before.classes, [
    {
      component: "bot",
      outcome: "authorization_denied",
      rejected: 0,
      saturated: 1,
      lost: 1,
      delivered: 0,
    },
  ]);
  gate.resolve();
  const after = (await logs.flush(1000)).observation;
  assert.equal(records.length, 1);
  assert.equal(before.pending, 1);
  assert.equal(before.counts.delivered, 0);
  assert.equal(before.classes.length, 1);
  assert.equal(after.counts.delivered, 1);
  assert.equal(after.coverage, "unknown");
});

test("invalid records cannot allocate a class or trigger sink delivery", async () => {
  let calls = 0;
  const logs = make(() => {
    calls++;
  });
  for (const input of [
    { ...sample, utc: "2026-02-29T12:00:00Z" },
    { ...sample, utc: "2026-11-17T12:00:00+00:00" },
    { ...sample, schema_version: "1" },
    { ...sample, event: "unknown" },
    { ...sample, [Symbol("extra")]: 1 },
  ])
    assert.equal(logs.report(input), "invalid_record");
  assert.equal((await logs.flush(1000)).outcome, "drained");
  assert.equal(calls, 0);
  assert.deepEqual(logs.snapshot().classes, []);
  assert.deepEqual(logs.snapshot().counts, { rejected: 5, saturated: 0, lost: 5, delivered: 0 });
});
