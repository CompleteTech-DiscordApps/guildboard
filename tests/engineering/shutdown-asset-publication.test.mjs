import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { chmod, lstat, mkdtemp, readFile, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const output = mkdtempSync(
  path.join(process.env.ENGINEERING_TEST_TMP || os.tmpdir(), "gb-shutdown-assets-"),
);
const children = [];
after(async () => {
  await Promise.all(children.map(stopChild));
  rmSync(output, { recursive: true, force: true });
});
writeFileSync(path.join(output, "package.json"), '{"type":"module"}');
const build = spawnSync(
  process.execPath,
  ["node_modules/typescript/lib/tsc.js", "-p", "apps/api/tsconfig.json", "--outDir", output],
  { encoding: "utf8" },
);
assert.equal(build.status, 0, build.stderr + build.stdout);

const bytes = Buffer.from("shutdown publication fixture");
const intent = {
  guildRef: "guild-test",
  boardRef: "board-test",
  assetRef: "asset-test",
  byteLength: bytes.length,
  sha256: createHash("sha256").update(bytes).digest("hex"),
};
const storeFor = (root) => ({ root, maxBytes: 1024 });
const assetName = `asset-${createHash("sha256")
  .update(
    JSON.stringify([
      "guildboard-private-asset-v1",
      intent.guildRef,
      intent.boardRef,
      intent.assetRef,
    ]),
  )
  .digest("hex")}`;

async function fixture() {
  const root = await mkdtemp(path.join(output, "store-"));
  await chmod(root, 0o700);
  return { root, store: storeFor(root) };
}

// Runs the compiled publisher as admitted coordinator work. The sync barrier
// holds either verified file content or the installed directory entry in place
// until the parent explicitly releases it.
async function coordinatorChild() {
  const request = await new Promise((resolve) => process.once("message", resolve));
  const watchdog = setTimeout(() => process.exit(1), 15_000);
  process.on("disconnect", () => process.exit(1));
  const { open } = await import("node:fs/promises");
  const { createGracefulShutdownCoordinator } = await import(request.apiUrl);
  const { publishPrivateAsset } = await import(request.publisherUrl);
  const events = [];
  const send = (message) =>
    new Promise((resolve, reject) =>
      process.send(message, (error) => (error ? reject(error) : resolve())),
    );
  const directory = await open(request.store.root, "r");
  const prototype = Object.getPrototypeOf(directory);
  await directory.close();
  const originalSync = prototype.sync;
  let fileSyncs = 0;
  prototype.sync = async function () {
    const kind = (await this.stat()).isDirectory() ? "directory" : "file";
    if (kind === "file") fileSyncs += 1;
    const pause =
      (request.barrier === "verified-stage" && kind === "file" && fileSyncs === 2) ||
      (request.barrier === "before-directory-sync" && kind === "directory");
    if (pause) {
      await send({ type: "barrier", barrier: request.barrier });
      await new Promise((resolve) => {
        process.on("message", function release(message) {
          if (message?.type !== "release") return;
          process.off("message", release);
          resolve();
        });
      });
    }
    return originalSync.call(this);
  };
  const coordinator = createGracefulShutdownCoordinator({
    drainMs: request.drainMs,
    reconnectMs: 1000,
    flushMs: 1000,
    closeSocketsWithReconnectGuidance() {
      events.push("reconnect-guidance");
    },
    flushTelemetry() {
      events.push("telemetry-flush");
    },
  });
  const admitted = coordinator.admit(async () => {
    const result = await publishPrivateAsset(
      request.store,
      request.intent,
      Buffer.from(request.bytes),
    );
    events.push("publication-settled");
    return result;
  });
  const completion = admitted.completion.then(
    (result) => ({ status: "resolved", result }),
    () => ({ status: "thrown" }),
  );
  const shutdown = coordinator.shutdown();
  if (coordinator.isAcceptingWork() || coordinator.admit(() => {}).admitted) {
    throw new Error("Shutdown did not close admission");
  }
  const drain = await shutdown;
  await send({ type: "shutdown", drain, events: [...events] });
  const task = await completion;
  await send({ type: "done", task, drain, events });
  prototype.sync = originalSync;
  clearTimeout(watchdog);
  process.removeAllListeners("disconnect");
  process.disconnect();
}

async function withinDeadline(promise, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} exceeded 5 seconds`)), 5000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function startChild(store, barrier, drainMs = 1000, taskIntent = intent, taskBytes = bytes) {
  const child = spawn(
    process.execPath,
    ["--input-type=module", "--eval", `(${coordinatorChild})();`],
    {
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    },
  );
  let stderr = "";
  child.stderr.on("data", (data) => {
    stderr = (stderr + data).slice(-4096);
  });
  const messages = [];
  const waiters = [];
  child.on("message", (message) => {
    messages.push(message);
    const index = waiters.findIndex((waiter) => waiter.type === message.type);
    if (index !== -1) waiters.splice(index, 1)[0].resolve(message);
  });
  const closed = new Promise((resolve, reject) => {
    child.once("close", (code, signal) => {
      if (code === 0) resolve({ code, signal });
      else reject(new Error(`Coordinator child exited ${code}/${signal}: ${stderr}`));
    });
    child.once("error", reject);
  });
  child.send({
    apiUrl: pathToFileURL(path.join(output, "graceful-shutdown.js")).href,
    publisherUrl: pathToFileURL(path.join(output, "private-asset-publication.js")).href,
    store,
    intent: taskIntent,
    bytes: taskBytes,
    barrier,
    drainMs,
  });
  const owned = {
    child,
    closed,
    messages,
    waitFor(type) {
      const existing = messages.find((message) => message.type === type);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        waiters.push({ type, resolve, reject });
        setTimeout(() => {
          const index = waiters.findIndex((waiter) => waiter.resolve === resolve);
          if (index !== -1) waiters.splice(index, 1);
          reject(new Error(`No ${type} message before deadline: ${stderr}`));
        }, 5000).unref();
      });
    },
  };
  children.push(owned);
  return owned;
}

async function stopChild(owned) {
  if (owned.child.pid && owned.child.exitCode === null && owned.child.signalCode === null)
    owned.child.kill("SIGKILL");
  try {
    await withinDeadline(owned.closed, "Coordinator child exit");
  } catch {
    // The close listener owns the child; after SIGKILL the bounded watchdog is
    // the final fallback for a failed local process teardown.
  }
}

async function assertPublished(root) {
  assert.deepEqual(await readdir(root), [assetName]);
  const file = path.join(root, assetName);
  const entry = await lstat(file, { bigint: true });
  assert.equal(entry.isFile(), true);
  assert.equal(entry.mode & 0o7777n, 0o400n);
  assert.equal(entry.nlink, 1n);
  assert.equal(entry.dev, (await stat(root, { bigint: true })).dev);
  assert.deepEqual(await readFile(file), bytes);
}

test("publication completion is drained before reconnect guidance; exact retry uses a fresh coordinator", async () => {
  const { root, store } = await fixture();
  const child = startChild(store, "before-directory-sync");
  assert.deepEqual(await withinDeadline(child.waitFor("barrier"), "directory sync barrier"), {
    type: "barrier",
    barrier: "before-directory-sync",
  });
  assert.deepEqual(await readdir(root), [assetName]);
  child.child.send({ type: "release" });
  const done = await withinDeadline(child.waitFor("done"), "coordinator completion");
  assert.deepEqual(done.task, { status: "resolved", result: { ok: true, outcome: "published" } });
  assert.deepEqual(done.drain, {
    drain: { outcome: "settled", pendingOperations: 0, failedOperations: 0 },
    reconnect: "completed",
    telemetry: "completed",
  });
  assert.deepEqual(done.events, ["publication-settled", "reconnect-guidance", "telemetry-flush"]);
  assert.deepEqual(await withinDeadline(child.closed, "coordinator child exit"), {
    code: 0,
    signal: null,
  });
  await assertPublished(root);

  const retry = startChild(store, undefined);
  const retried = await withinDeadline(retry.waitFor("done"), "fresh coordinator retry");
  assert.deepEqual(retried.task, {
    status: "resolved",
    result: { ok: true, outcome: "already-published" },
  });
  assert.deepEqual(retried.drain.drain, {
    outcome: "settled",
    pendingOperations: 0,
    failedOperations: 0,
  });
  assert.deepEqual(retried.events, [
    "publication-settled",
    "reconnect-guidance",
    "telemetry-flush",
  ]);
  assert.deepEqual(await withinDeadline(retry.closed, "retry child exit"), {
    code: 0,
    signal: null,
  });
  await assertPublished(root);
});

test("drain deadline reports pending publication without cancelling it or claiming success", async () => {
  const { root, store } = await fixture();
  const child = startChild(store, "before-directory-sync", 25);
  assert.deepEqual(await withinDeadline(child.waitFor("barrier"), "directory sync barrier"), {
    type: "barrier",
    barrier: "before-directory-sync",
  });
  const shutdown = await withinDeadline(child.waitFor("shutdown"), "deadline result");
  assert.deepEqual(shutdown.drain, {
    drain: { outcome: "deadline-elapsed", pendingOperations: 1, failedOperations: 0 },
    reconnect: "completed",
    telemetry: "completed",
  });
  assert.deepEqual(shutdown.events, ["reconnect-guidance", "telemetry-flush"]);
  assert.deepEqual(await readdir(root), [assetName]);
  child.child.send({ type: "release" });
  const done = await withinDeadline(child.waitFor("done"), "released publisher completion");
  assert.deepEqual(done.task, { status: "resolved", result: { ok: true, outcome: "published" } });
  assert.deepEqual(done.drain, shutdown.drain);
  assert.deepEqual(done.events, ["reconnect-guidance", "telemetry-flush", "publication-settled"]);
  assert.deepEqual(await withinDeadline(child.closed, "released publisher exit"), {
    code: 0,
    signal: null,
  });
  await assertPublished(root);

  const retry = startChild(store, undefined);
  const retried = await withinDeadline(retry.waitFor("done"), "fresh coordinator retry");
  assert.deepEqual(retried.task, {
    status: "resolved",
    result: { ok: true, outcome: "already-published" },
  });
  assert.deepEqual(await withinDeadline(retry.closed, "retry child exit"), {
    code: 0,
    signal: null,
  });
  await assertPublished(root);
});

test("resolved publication errors are not thrown task failures", async () => {
  const { createGracefulShutdownCoordinator } = await import(
    pathToFileURL(path.join(output, "graceful-shutdown.js"))
  );
  const { publishPrivateAsset } = await import(
    pathToFileURL(path.join(output, "private-asset-publication.js"))
  );
  const coordinator = createGracefulShutdownCoordinator({
    drainMs: 1000,
    reconnectMs: 1000,
    flushMs: 1000,
    closeSocketsWithReconnectGuidance() {},
    flushTelemetry() {},
  });
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const rejectedPublication = coordinator.admit(async () => {
    await gate;
    return publishPrivateAsset(
      { ...storeFor("relative-path"), root: "relative-path" },
      intent,
      bytes,
    );
  });
  const thrown = coordinator.admit(async () => {
    await gate;
    throw new Error("synthetic task exception");
  });
  const rejection = assert.rejects(thrown.completion, /synthetic task exception/u);
  const shutdown = coordinator.shutdown();
  assert.equal(coordinator.isAcceptingWork(), false);
  release();
  assert.deepEqual(await rejectedPublication.completion, {
    ok: false,
    code: "DEPENDENCY_UNAVAILABLE",
  });
  await rejection;
  assert.deepEqual((await shutdown).drain, {
    outcome: "settled",
    pendingOperations: 0,
    failedOperations: 1,
  });
});
