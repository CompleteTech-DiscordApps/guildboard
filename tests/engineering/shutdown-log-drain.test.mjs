import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const output = mkdtempSync(
  path.join(process.env.ENGINEERING_TEST_TMP || os.tmpdir(), "gb-shutdown-log-drain-"),
);
after(() => rmSync(output, { recursive: true, force: true }));
writeFileSync(path.join(output, "package.json"), '{"type":"module"}');
const build = spawnSync(
  process.execPath,
  ["node_modules/typescript/lib/tsc.js", "-p", "apps/api/tsconfig.json", "--outDir", output],
  { encoding: "utf8" },
);
assert.equal(build.status, 0, build.stderr + build.stdout);
const { createGracefulShutdownCoordinator } = await import(
  pathToFileURL(path.join(output, "graceful-shutdown.js"))
);
const { createOperationalLogReporter } = await import(
  pathToFileURL(path.join(output, "operational-log-reporter.js"))
);

const sample = Object.freeze({
  schema_version: 1,
  utc: "2026-12-30T00:00:00Z",
  component: "api",
  event: "lifecycle",
  outcome: "success",
});
const boundary = { maxCorrelations: 2, correlationTtlMs: 60_000, monotonicNow: () => 10 };
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const makeReporter = (sink, capacity = 4) =>
  createOperationalLogReporter({ boundary, capacity, counterLimit: 100, sink });
const makeCoordinator = (flushTelemetry, hooks = []) =>
  createGracefulShutdownCoordinator({
    drainMs: 1000,
    reconnectMs: 1000,
    flushMs: 1000,
    closeSocketsWithReconnectGuidance: () => hooks.push("socket-guidance"),
    flushTelemetry,
  });

test("drains queued and active records after admission closes, then closes the reporter", async () => {
  const gates = [deferred(), deferred(), deferred()];
  const events = [];
  const seen = [];
  const logs = makeReporter((record) => {
    seen.push(record);
    const delivery = seen.length;
    events.push(`delivery-${delivery}-start`);
    return gates[delivery - 1].promise.then(() => events.push(`delivery-${delivery}-settled`));
  });
  assert.equal(logs.report({ ...sample, event: "journey" }), "queued");
  assert.equal(logs.report({ ...sample, event: "dependency" }), "queued");
  await turn();
  assert.deepEqual(logs.snapshot().pending, 2);
  assert.equal(logs.snapshot().inFlight, 1);

  const operation = deferred();
  const coordinator = makeCoordinator(async (signal) => {
    events.push("reporter-close-start");
    const result = await logs.close(1000, signal);
    events.push(`reporter-close-${result.outcome}`);
  }, events);
  const admitted = coordinator.admit(async () => {
    await operation.promise;
    assert.equal(logs.reportError({ ...sample, outcome: "authorization_denied" }), "queued");
    return "committed-result";
  });
  assert.equal(admitted.admitted, true);
  const shutdown = coordinator.shutdown();
  assert.equal(coordinator.shutdown(), shutdown);
  assert.equal(coordinator.isAcceptingWork(), false);
  assert.deepEqual(coordinator.admit(() => events.push("refused-operation")), { admitted: false });
  operation.resolve();
  assert.equal(await admitted.completion, "committed-result");

  await turn();
  assert.deepEqual(events.slice(0, 2), ["delivery-1-start", "socket-guidance"]);
  assert.equal(logs.snapshot().pending, 3);
  for (let index = 0; index < gates.length; index++) {
    gates[index].resolve();
    if (index < gates.length - 1) await turn();
  }
  const result = await shutdown;
  assert.deepEqual(result, {
    drain: { outcome: "settled", pendingOperations: 0, failedOperations: 0 },
    reconnect: "completed",
    telemetry: "completed",
  });
  assert.deepEqual(seen.map(({ outcome }) => outcome), [
    "success",
    "success",
    "authorization_denied",
  ]);
  assert.deepEqual(logs.snapshot().counts, {
    rejected: 0,
    saturated: 0,
    lost: 0,
    delivered: 3,
  });
  assert.deepEqual(logs.snapshot().pending, 0);
  assert.equal(events.at(-1), "reporter-close-drained");
  assert.ok(events.indexOf("socket-guidance") < events.indexOf("reporter-close-start"));
});

test("a rejected sink delivery marks telemetry loss without changing admitted work", async () => {
  const first = deferred();
  const second = deferred();
  const seen = [];
  const logs = makeReporter((record) => {
    seen.push(record);
    return seen.length === 1 ? first.promise : second.promise;
  });
  const operation = deferred();
  const events = [];
  const coordinator = makeCoordinator(async (signal) => {
    const closed = await logs.close(1000, signal);
    events.push(`reporter-close-${closed.outcome}`);
  }, events);
  const admitted = coordinator.admit(async () => {
    await operation.promise;
    assert.equal(logs.report({ ...sample, event: "journey" }), "queued");
    assert.equal(logs.reportError({ ...sample, outcome: "dependency_unavailable" }), "queued");
    return { outcome: "operation-accepted" };
  });
  const shutdown = coordinator.shutdown();
  operation.resolve();
  assert.deepEqual(await admitted.completion, { outcome: "operation-accepted" });
  await turn();
  first.reject(new Error("synthetic sink rejection"));
  await turn();
  assert.equal(seen.length, 2);
  second.resolve();
  const result = await shutdown;
  assert.equal(result.drain.outcome, "settled");
  assert.equal(result.telemetry, "completed");
  assert.equal(events.at(-1), "reporter-close-drained");
  assert.deepEqual(logs.snapshot().counts, {
    rejected: 0,
    saturated: 0,
    lost: 1,
    delivered: 1,
  });
  assert.equal(logs.snapshot().coverage, "unknown");
});

test("an aborted reporter flush accounts queued and active records and ignores late settlement", async () => {
  const active = deferred();
  const seen = [];
  const logs = makeReporter((record, signal) => {
    seen.push(record);
    assert.equal(signal.aborted, false);
    return active.promise;
  });
  const operation = deferred();
  const events = [];
  const coordinator = createGracefulShutdownCoordinator({
    drainMs: 1000,
    reconnectMs: 1000,
    flushMs: 10,
    closeSocketsWithReconnectGuidance: () => events.push("socket-guidance"),
    flushTelemetry: async (signal) => {
      events.push("reporter-close-start");
      const result = await logs.close(1000, signal);
      events.push(`reporter-close-${result.outcome}`);
    },
  });
  const admitted = coordinator.admit(async () => {
    await operation.promise;
    assert.equal(logs.report({ ...sample, event: "journey" }), "queued");
    assert.equal(logs.reportError({ ...sample, outcome: "interrupted" }), "queued");
    return "still-accepted";
  });
  const shutdown = coordinator.shutdown();
  operation.resolve();
  assert.equal(await admitted.completion, "still-accepted");
  const result = await shutdown;
  assert.equal(result.drain.outcome, "settled");
  assert.equal(result.telemetry, "deadline-elapsed");
  assert.equal(events.at(-1), "reporter-close-interrupted");
  assert.equal(logs.snapshot().pending, 1);
  assert.equal(logs.snapshot().inFlight, 1);
  assert.equal(logs.snapshot().coverage, "unknown");
  assert.equal(logs.snapshot().counts.lost, 2);

  active.resolve();
  await turn();
  assert.equal(seen.length, 1);
  assert.equal(logs.snapshot().pending, 0);
  assert.equal(logs.snapshot().counts.delivered, 0);
  assert.equal(logs.snapshot().counts.lost, 2);
});
