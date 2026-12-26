import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const output = mkdtempSync(path.join(os.tmpdir(), "gb-telemetry-"));
after(() => rmSync(output, { recursive: true, force: true }));
writeFileSync(path.join(output, "package.json"), '{"type":"module"}');
const build = spawnSync(
  process.execPath,
  ["node_modules/typescript/lib/tsc.js", "-p", "apps/api/tsconfig.json", "--outDir", output],
  { encoding: "utf8" },
);
assert.equal(build.status, 0, build.stderr + build.stdout);
const { createTelemetry } = await import(pathToFileURL(path.join(output, "telemetry.js")));

function fixture(overrides = {}) {
  const events = [],
    lines = [],
    phases = [];
  return {
    events,
    lines,
    phases,
    options: {
      startUtc: "2026-12-26T00:00:00Z",
      endUtc: "2026-12-26T00:05:00Z",
      boundary: { maxCorrelations: 4, correlationTtlMs: 1000, monotonicNow: () => 1 },
      capacity: 10,
      counterLimit: 100,
      port: 0,
      journal: (line) => {
        lines.push(line);
      },
      authenticate: (value) => value === "Bearer secret",
      access: (outcome) => {
        events.push(outcome);
      },
      finalWindow: async (window) => {
        phases.push("handoff");
        assert.equal(window.status.coverage, "unknown");
        return true;
      },
      drainMs: 500,
      reconnectMs: 500,
      flushMs: 500,
      closeSocketsWithReconnectGuidance: () => {
        phases.push("reconnect");
      },
      ...overrides,
    },
  };
}

test("restricted log sink, authenticated loopback metrics, and ordered shutdown", async () => {
  const f = fixture();
  const service = createTelemetry(f.options);
  const address = await service.listen();
  assert.equal(address.address, "127.0.0.1");
  assert.equal(service.metrics.setGauge("active_sockets", { component: "collaboration" }, 3), true);
  const url = `http://127.0.0.1:${address.port}/metrics`;
  assert.equal((await fetch(url)).status, 403);
  assert.equal((await fetch(url, { headers: { authorization: "Bearer wrong" } })).status, 403);
  const response = await fetch(url, { headers: { authorization: "Bearer secret" } });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).snapshot[0].value, 3);
  assert.deepEqual(f.events, ["denied", "denied", "allowed"]);
  const log = {
    schema_version: 1,
    utc: "2026-12-26T00:00:00Z",
    component: "api",
    event: "journey",
    outcome: "success",
  };
  assert.equal(service.logs.report({ ...log, board: "private" }), "invalid_record");
  assert.equal(service.logs.report(log), "queued");
  let finish;
  const task = service.shutdownCoordinator.admit(
    () =>
      new Promise((r) => {
        finish = r;
      }),
  );
  const stopping = service.shutdown();
  assert.equal(service.shutdownCoordinator.admit(() => {}).admitted, false);
  finish();
  await task.completion;
  const result = await stopping;
  assert.equal(result.telemetry, "completed");
  assert.deepEqual(f.phases, ["reconnect", "handoff"]);
  assert.equal(f.lines.length, 1);
  assert.deepEqual(JSON.parse(f.lines[0]), log);
  assert.ok(f.lines[0].endsWith("\n"));
});

test("access logging failure denies reads and failed handoff fails shutdown", async () => {
  const f = fixture({
    access: () => {
      throw Error("private");
    },
    finalWindow: () => false,
  });
  const service = createTelemetry(f.options);
  const address = await service.listen();
  const res = await fetch(`http://127.0.0.1:${address.port}/metrics`, {
    headers: { authorization: "Bearer secret" },
  });
  assert.equal(res.status, 503);
  assert.equal((await res.text()).includes("private"), false);
  assert.equal((await service.shutdown()).telemetry, "failed");
});

test("deadline aborts a stalled handoff and closes listener", async () => {
  let signal;
  const f = fixture({
    flushMs: 30,
    finalWindow: (_window, s) => {
      signal = s;
      return new Promise(() => {});
    },
  });
  const service = createTelemetry(f.options);
  const address = await service.listen();
  assert.equal((await service.shutdown()).telemetry, "deadline-elapsed");
  assert.equal(signal.aborted, true);
  await assert.rejects(fetch(`http://127.0.0.1:${address.port}/metrics`));
});

test("invalid setup and verifier errors fail closed without exposing metrics", async () => {
  const f = fixture();
  assert.throws(() => createTelemetry({ ...f.options, port: -1 }), TypeError);
  assert.equal(f.lines.length, 0);
  const g = fixture({
    authenticate: () => {
      throw Error("credential");
    },
  });
  const service = createTelemetry(g.options);
  const address = await service.listen();
  const responses = await Promise.all(
    Array.from({ length: 4 }, () =>
      fetch(`http://127.0.0.1:${address.port}/metrics`, {
        headers: { authorization: "Bearer secret" },
      }),
    ),
  );
  for (const response of responses) {
    assert.equal(response.status, 403);
    assert.equal(await response.text(), "");
  }
  assert.deepEqual(g.events, ["denied", "denied", "denied", "denied"]);
  assert.equal(service.metrics.snapshot().length, 0);
  await service.shutdown();
  assert.equal(
    service.metrics.setGauge("active_sockets", { component: "collaboration" }, 1),
    false,
  );
});
