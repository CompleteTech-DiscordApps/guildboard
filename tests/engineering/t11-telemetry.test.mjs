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

const collector = { readerId: "collector", scope: "metrics" };
const denied = { outcome: "denied", readerId: null, scope: null };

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
      authenticate: (value) => (value === "Bearer secret" ? collector : null),
      access: (event) => {
        events.push(event);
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
  assert.deepEqual(f.events, [denied, denied, { outcome: "allowed", ...collector }]);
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

test("overlapping scrapes retain their verified reader and scope through evidence failure", async (t) => {
  const shared = {};
  const events = [];
  const bothStarted = Promise.withResolvers();
  const first = { readerId: "collector-a", scope: "primary" };
  const second = { readerId: "collector-b", scope: "backup" };
  const f = fixture({
    authenticate: (value) => {
      Object.assign(shared, value === "Bearer first" ? first : second);
      queueMicrotask(() => Object.assign(shared, { readerId: "changed", scope: "changed" }));
      return shared;
    },
    access: async (event) => {
      events.push(event);
      if (events.length === 2) bothStarted.resolve();
      await bothStarted.promise;
      if (event.readerId === first.readerId) throw new Error("evidence unavailable");
    },
  });
  const service = createTelemetry(f.options);
  t.after(() => service.shutdown());
  const { port } = await service.listen();
  const scrape = (authorization) =>
    fetch(`http://127.0.0.1:${port}/metrics`, { headers: { authorization } });
  const [failed, ok] = await Promise.all([scrape("Bearer first"), scrape("Bearer second")]);
  assert.deepEqual(
    events.sort((a, b) => a.readerId.localeCompare(b.readerId)),
    [
      { outcome: "allowed", ...first },
      { outcome: "allowed", ...second },
    ],
  );
  assert.ok(events.every(Object.isFrozen));
  assert.equal(failed.status, 503);
  assert.equal(await failed.text(), "");
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), {
    snapshot: service.metrics.snapshot(),
    status: service.metrics.status(),
  });
});

test("malformed verifier results yield only anonymous denial evidence", async (t) => {
  let result;
  const f = fixture({ authenticate: () => result });
  const service = createTelemetry(f.options);
  t.after(() => service.shutdown());
  const { port } = await service.listen();
  for (result of [
    true,
    { scope: "primary" },
    { readerId: "collector" },
    { readerId: "a".repeat(65), scope: "primary" },
    { readerId: "collector", scope: "b".repeat(65) },
    { readerId: "Bearer invalid", scope: "primary" },
    { readerId: "collector", scope: "" },
    { readerId: "collector", scope: "primary\n" },
  ]) {
    const response = await fetch(`http://127.0.0.1:${port}/metrics`, {
      headers: { authorization: "Bearer invalid" },
    });
    assert.equal(response.status, 403);
    assert.equal(await response.text(), "");
    assert.deepEqual(f.events.pop(), denied);
  }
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

test("collector can scrape the sealed window while handoff awaits confirmation", async () => {
  let handoffStarted, confirm;
  const started = new Promise((resolve) => (handoffStarted = resolve));
  const f = fixture({
    finalWindow: (window) => {
      handoffStarted(window);
      return new Promise((resolve) => (confirm = resolve));
    },
  });
  const service = createTelemetry(f.options);
  const { port } = await service.listen();
  service.metrics.setGauge("active_sockets", { component: "collaboration" }, 3);
  const shutdown = service.shutdown();
  const window = await started;
  assert.equal(
    service.metrics.setGauge("active_sockets", { component: "collaboration" }, 4),
    false,
  );
  const url = `http://127.0.0.1:${port}/metrics`;
  assert.equal((await fetch(url)).status, 403);
  const response = await fetch(url, { headers: { authorization: "Bearer secret" } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), window);
  confirm(true);
  assert.equal((await shutdown).telemetry, "completed");
  await assert.rejects(fetch(url));
});

test("shutdown stops admission before access cancellation callbacks", async () => {
  let service,
    entered,
    admission,
    ran = false;
  const accessStarted = new Promise((resolve) => (entered = resolve));
  const f = fixture({
    access: (_event, signal) =>
      new Promise((resolve) => {
        signal.addEventListener("abort", () => {
          admission = service.shutdownCoordinator.admit(() => (ran = true));
          resolve();
        });
        entered();
      }),
  });
  service = createTelemetry(f.options);
  const { port } = await service.listen();
  const request = fetch(`http://127.0.0.1:${port}/metrics`, {
    headers: { authorization: "Bearer secret" },
  });
  await accessStarted;
  const shutdown = service.shutdown();
  assert.equal(admission.admitted, false);
  assert.equal(ran, false);
  await request.catch(() => {});
  assert.equal((await shutdown).telemetry, "completed");
});

test("repeated shutdown does not cancel a handoff scrape", async () => {
  let handoffStarted, confirm, accessStarted, finishAccess, accessSignal;
  const started = new Promise((resolve) => (handoffStarted = resolve));
  const checking = new Promise((resolve) => (accessStarted = resolve));
  const f = fixture({
    finalWindow: () => {
      handoffStarted();
      return new Promise((resolve) => (confirm = resolve));
    },
    access: (_event, signal) => {
      accessSignal = signal;
      accessStarted();
      return new Promise((resolve) => (finishAccess = resolve));
    },
  });
  const service = createTelemetry(f.options);
  const { port } = await service.listen();
  const shutdown = service.shutdown();
  await started;
  const request = fetch(`http://127.0.0.1:${port}/metrics`, {
    headers: { authorization: "Bearer secret" },
  });
  await checking;
  assert.equal(service.shutdown(), shutdown);
  assert.equal(accessSignal.aborted, false);
  finishAccess();
  assert.equal((await request).status, 200);
  confirm(true);
  assert.equal((await shutdown).telemetry, "completed");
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
  assert.deepEqual(g.events, [denied, denied, denied, denied]);
  assert.equal(service.metrics.snapshot().length, 0);
  await service.shutdown();
  assert.equal(
    service.metrics.setGauge("active_sockets", { component: "collaboration" }, 1),
    false,
  );
});

test("rejected handoff waits for the journal before reporting failure", async () => {
  let finishJournal;
  const f = fixture({
    journal: () =>
      new Promise((resolve) => {
        finishJournal = resolve;
      }),
    finalWindow: () => {
      throw new Error("handoff failed");
    },
  });
  const service = createTelemetry(f.options);
  service.logs.report({
    schema_version: 1,
    utc: "2026-12-26T00:00:00Z",
    component: "api",
    event: "journey",
    outcome: "success",
  });
  let finished = false;
  const shutdown = service.shutdown().then((result) => {
    finished = true;
    return result;
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(finished, false);
  finishJournal();
  assert.equal((await shutdown).telemetry, "failed");
});

test("only shutdown controls journal flushing and its deadline aborts the sink", async () => {
  let journalSignal;
  const f = fixture({
    flushMs: 40,
    journal: (_line, signal) => {
      journalSignal = signal;
      return new Promise(() => {});
    },
  });
  const service = createTelemetry(f.options);
  assert.equal(service.logs.flush, undefined);
  assert.equal(service.logs.close, undefined);
  service.logs.report({
    schema_version: 1,
    utc: "2026-12-26T00:00:00Z",
    component: "api",
    event: "journey",
    outcome: "success",
  });
  const result = await service.shutdown();
  assert.ok(["failed", "deadline-elapsed"].includes(result.telemetry));
  assert.equal(journalSignal.aborted, true);
  assert.equal(service.logs.snapshot().pending, 1);
});

test("stalled access checks time out, stay counted, and are aborted on shutdown", async (t) => {
  let verified = 0;
  const pending = [];
  const f = fixture({
    authenticate: (value) => {
      verified++;
      return value === "Bearer secret" ? collector : null;
    },
    access: (_event, signal) => new Promise((resolve) => pending.push({ signal, resolve })),
  });
  const service = createTelemetry(f.options);
  const { port } = await service.listen();
  const url = `http://127.0.0.1:${port}/metrics`;
  const request = () => fetch(url, { headers: { authorization: "Bearer secret" } });
  t.after(() => service.shutdown());
  const first = Array.from({ length: 16 }, request);
  while (pending.length < 16) await new Promise((resolve) => setTimeout(resolve, 5));
  const overloaded = await fetch(url, { headers: { authorization: "Bearer wrong" } });
  assert.equal(overloaded.status, 503);
  assert.equal(await overloaded.text(), "");
  assert.equal(verified, 16);
  assert.equal(pending.length, 16);
  assert.equal(service.overloadDenials(), 1);
  const responses = await Promise.all(first);
  for (const response of responses) {
    assert.equal(response.status, 503);
    assert.equal(await response.text(), "");
  }
  assert.ok(pending.every(({ signal }) => signal.aborted));
  assert.equal((await request()).status, 503);
  assert.equal(pending.length, 16);
  assert.equal(verified, 16);
  assert.equal(service.overloadDenials(), 2);
  pending[0].resolve();
  await new Promise((resolve) => setImmediate(resolve));
  const next = request();
  while (pending.length < 17) await new Promise((resolve) => setTimeout(resolve, 5));
  await service.shutdownCoordinator.shutdown();
  assert.equal(pending[16].signal.aborted, true);
  assert.equal(verified, 17);
  assert.equal(service.overloadDenials(), 2);
  await next.catch(() => {});
  pending.forEach(({ resolve }) => resolve());
});

test("mutating options.flushMs after construction preserves the shared shutdown deadline", async () => {
  let aborted = false;
  const f = fixture({
    flushMs: 500,
    journal: (line, signal) =>
      new Promise((resolve) => {
        signal.addEventListener("abort", () => {
          aborted = true;
        });
        setTimeout(() => {
          f.lines.push(line);
          resolve();
        }, 50);
      }),
  });
  const service = createTelemetry(f.options);
  f.options.flushMs = 5;
  const log = {
    schema_version: 1,
    utc: "2026-12-26T00:00:00Z",
    component: "api",
    event: "journey",
    outcome: "success",
  };
  assert.equal(service.logs.report(log), "queued");
  const result = await service.shutdown();
  assert.equal(result.telemetry, "completed");
  assert.equal(aborted, false);
  assert.equal(f.lines.length, 1);
  assert.equal(service.logs.snapshot().counts.delivered, 1);
  assert.equal(service.logs.snapshot().counts.lost, 0);
  assert.equal(service.logs.snapshot().coverage, "no_loss_observed");

  let reads = 0;
  const g = fixture({
    journal: (line) =>
      new Promise((resolve) => {
        setTimeout(() => {
          g.lines.push(line);
          resolve();
        }, 50);
      }),
  });
  Object.defineProperty(g.options, "flushMs", {
    configurable: true,
    enumerable: true,
    get: () => (++reads === 1 ? 500 : Number.NaN),
  });
  const singleRead = createTelemetry(g.options);
  assert.equal(reads, 1);
  assert.equal(singleRead.logs.report(log), "queued");
  assert.equal((await singleRead.shutdown()).telemetry, "completed");
  assert.equal(reads, 1);
  assert.equal(g.lines.length, 1);
});
