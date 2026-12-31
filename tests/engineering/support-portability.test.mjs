import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const launcherRelative = "scripts/verification/support-portability.mjs";
const suitePaths = [
  "tests/engineering/t12-test-clock-ids.test.mjs",
  "tests/engineering/t12-fake-discord.test.mjs",
  "tests/engineering/verify-reconnect.test.mjs",
];
const temporaryRoots = [];

after(() => {
  for (const root of temporaryRoots) rmSync(root, { recursive: true, force: true });
});

function makeCheckout() {
  const parent = mkdtempSync(path.join(os.tmpdir(), "guildboard support portability "));
  temporaryRoots.push(parent);
  const root = path.join(parent, "checkout with spaces");
  const launcher = path.join(root, launcherRelative);
  mkdirSync(path.dirname(launcher), { recursive: true });
  cpSync(path.join(repositoryRoot, launcherRelative), launcher);
  return { root, launcher };
}

function writeSuites(root, contents) {
  for (const [index, relative] of suitePaths.entries()) {
    const suitePath = path.join(root, relative);
    mkdirSync(path.dirname(suitePath), { recursive: true });
    if (contents[index] !== undefined) writeFileSync(suitePath, contents[index]);
  }
}

function run(launcher, cwd) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [launcher], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 8_000,
    maxBuffer: 2 * 1024 * 1024,
  });
}

const passingSuite = 'import { test } from "node:test"; test("fixture pass", () => {});';

test("launcher resolves checkout-relative suites from a path containing spaces", () => {
  const { launcher } = makeCheckout();
  const arbitraryWorkingDirectory = path.join(
    path.dirname(launcher),
    "working directory with spaces",
  );
  mkdirSync(arbitraryWorkingDirectory);
  writeSuites(path.dirname(path.dirname(path.dirname(launcher))), [
    passingSuite,
    passingSuite,
    passingSuite,
  ]);

  const result = run(launcher, arbitraryWorkingDirectory);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /# tests 3/);
});

test("launcher fails closed when a named suite is missing", () => {
  const { root, launcher } = makeCheckout();
  writeSuites(root, [passingSuite, passingSuite]);

  const result = run(launcher, root);
  assert.equal(result.status, 1, result.stderr + result.stdout);
  assert.match(result.stderr, /verify-reconnect\.test\.mjs/);
});

test("launcher propagates a failing child suite", () => {
  const { root, launcher } = makeCheckout();
  writeSuites(root, [
    passingSuite,
    'import { test } from "node:test"; test("fixture failure", () => { throw Error("child marker"); });',
    passingSuite,
  ]);

  const result = run(launcher, root);
  assert.notEqual(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout + result.stderr, /child marker/);
});

test("launcher rejects a successful Node exit that ran zero tests", () => {
  const { root, launcher } = makeCheckout();
  writeSuites(root, ["export {};", "export {};", "export {};"]);

  const result = run(launcher, root);
  assert.equal(result.status, 1, result.stderr + result.stdout);
  assert.match(result.stdout, /# tests 3/);
});

test("launcher rejects suites where every test is skipped", () => {
  const { root, launcher } = makeCheckout();
  const skippedSuite = 'import { test } from "node:test"; test.skip("fixture skipped", () => {});';
  writeSuites(root, [skippedSuite, skippedSuite, skippedSuite]);

  const result = run(launcher, root);
  assert.equal(result.status, 1, result.stderr + result.stdout);
  assert.match(result.stdout, /# pass 0/);
  assert.match(result.stdout, /# skipped 3/);
});

test("launcher forwards termination and exits unsuccessfully", async () => {
  const { root, launcher } = makeCheckout();
  writeSuites(root, [
    'import { test } from "node:test"; test("keeps child alive", async () => { await new Promise(() => {}); });',
    passingSuite,
    passingSuite,
  ]);

  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, [launcher], { cwd: root, env, stdio: "ignore" });
  const closed = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("launcher did not stop after SIGTERM")), 6_000);
    child.once("error", reject);
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });
  await new Promise((resolve) => setTimeout(resolve, 250));
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  const result = await closed;
  assert.ok(result.code !== 0 || result.signal !== null, JSON.stringify(result));
});

test("repository suite paths used by this launcher exist", () => {
  for (const suite of suitePaths) assert.ok(existsSync(path.join(repositoryRoot, suite)), suite);
});

test("real support fixtures pass when launched outside the checkout", () => {
  const workingDirectory = mkdtempSync(path.join(os.tmpdir(), "guildboard external cwd "));
  temporaryRoots.push(workingDirectory);
  const result = run(path.join(repositoryRoot, launcherRelative), workingDirectory);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /# tests \d+/);
});
