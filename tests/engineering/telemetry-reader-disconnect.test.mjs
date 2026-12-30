import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const output = mkdtempSync(path.join(os.tmpdir(), "gb-reader-disconnect-"));
after(() => rmSync(output, { recursive: true, force: true }));
writeFileSync(path.join(output, "package.json"), '{"type":"module"}');
const build = spawnSync(
  process.execPath,
  [
    "node_modules/typescript/lib/tsc.js",
    "--target",
    "ES2022",
    "--module",
    "NodeNext",
    "--moduleResolution",
    "NodeNext",
    "--strict",
    "--skipLibCheck",
    "--types",
    "node",
    "--typeRoots",
    "node_modules/@types",
    "--outDir",
    output,
    "apps/api/src/telemetry.ts",
  ],
  { encoding: "utf8" },
);
assert.equal(build.status, 0, build.stderr + build.stdout);
const { createTelemetry } = await import(pathToFileURL(path.join(output, "telemetry.js")));

const maxAccessChecks = 16;
const responseDeadlineMs = 1000;

function within(promise, description, timeoutMs = 700) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Timed out waiting for ${description}`)),
        timeoutMs,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

function waitFor(predicate, description, timeoutMs = 700) {
  const deadline = performance.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const poll = () => {
      if (predicate()) return resolve();
      if (performance.now() >= deadline)
        return reject(new Error(`Timed out waiting for ${description}`));
      setTimeout(poll, 5);
    };
    poll();
  });
}

function loopbackGet(port, readerId) {
  let req;
  const response = new Promise((resolve, reject) => {
    req = httpRequest(
      {
        host: "127.0.0.1",
        port,
        path: "/metrics",
        method: "GET",
        headers: { authorization: `Bearer ${readerId}` },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }),
        );
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
  return { request: req, response };
}

test("disconnect aborts access evidence while ignored cancellation keeps its slot", async (t) => {
  const events = [];
  const checks = new Map();
  const lines = [];
  const f = {
    startUtc: "2026-12-26T00:00:00Z",
    endUtc: "2026-12-26T00:05:00Z",
    boundary: { maxCorrelations: 4, correlationTtlMs: 1000, monotonicNow: () => 1 },
    capacity: 10,
    counterLimit: 100,
    port: 0,
    journal: (line) => lines.push(line),
    authenticate: (credential) => {
      const readerId = credential.startsWith("Bearer ") ? credential.slice(7) : "";
      return /^[A-Za-z0-9_.-]+$/.test(readerId) ? { readerId, scope: "metrics" } : null;
    },
    access: (event, signal) => {
      events.push(event);
      let finish;
      const settled = new Promise((resolve) => {
        finish = resolve;
      });
      checks.set(event.readerId, { signal, finish });
      return settled;
    },
    finalWindow: async () => true,
    drainMs: 500,
    reconnectMs: 500,
    flushMs: 500,
    closeSocketsWithReconnectGuidance: () => {},
  };
  const service = createTelemetry(f);
  const { port } = await service.listen();
  const clients = [];
  t.after(async () => {
    for (const client of clients) client.request.destroy();
    for (const { finish } of checks.values()) finish();
    await service.shutdown();
  });

  const firstClient = loopbackGet(port, "reader-0");
  clients.push(firstClient);
  const first = firstClient.response;
  const start = (readerId) => {
    const client = loopbackGet(port, readerId);
    clients.push(client);
    return client.response;
  };
  const active = Array.from({ length: maxAccessChecks - 1 }, (_, i) => start(`reader-${i + 1}`));
  await waitFor(() => checks.size === maxAccessChecks, "all access callbacks to enter");

  const firstSignal = checks.get("reader-0").signal;
  const aborted = new Promise((resolve) =>
    firstSignal.addEventListener("abort", resolve, { once: true }),
  );
  const disconnectedAt = performance.now();
  firstClient.request.destroy();
  await first.catch(() => {});
  await within(aborted, "disconnect cancellation before the response deadline");
  assert.ok(performance.now() - disconnectedAt < responseDeadlineMs);
  assert.equal(firstSignal.aborted, true);
  assert.equal(checks.get("reader-1").signal.aborted, false);

  const overloaded = await start("reader-overload");
  assert.deepEqual(await overloaded, { status: 503, body: "" });
  assert.equal(service.overloadDenials(), 1);

  for (let i = 1; i < maxAccessChecks; i++) checks.get(`reader-${i}`).finish();
  const activeResponses = await Promise.all(active);
  assert.ok(activeResponses.every(({ status, body }) => status === 200 && body.length > 0));
  assert.equal(checks.get("reader-1").signal.aborted, false);
  assert.equal(checks.get("reader-0").signal.aborted, true);

  checks.get("reader-0").finish();
  await new Promise((resolve) => setImmediate(resolve));
  const fresh = start("reader-fresh");
  await waitFor(() => checks.has("reader-fresh"), "fresh authorized access callback");
  checks.get("reader-fresh").finish();
  const freshResponse = await fresh;
  assert.equal(freshResponse.status, 200);
  assert.ok(JSON.parse(freshResponse.body).snapshot);
  assert.equal(service.overloadDenials(), 1);

  assert.deepEqual(
    events
      .filter(({ outcome }) => outcome === "allowed")
      .map(({ readerId, scope }) => ({ readerId, scope })),
    [
      ...Array.from({ length: maxAccessChecks }, (_, i) => ({
        readerId: `reader-${i}`,
        scope: "metrics",
      })),
      { readerId: "reader-fresh", scope: "metrics" },
    ],
  );
  assert.ok(events.every(Object.isFrozen));
  assert.ok(lines.every((line) => !line.includes("Bearer")));
  assert.equal((await service.shutdown()).telemetry, "completed");
});
