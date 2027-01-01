import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LAUNCHER = path.join(ROOT, "scripts/verification/run_fixture_leaks.mjs");
const NODE = process.execPath;

async function withSuites(callback) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "fixture-leaks-"));
  try {
    return await callback(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function suite(directory, name, source) {
  const target = path.join(directory, name);
  await writeFile(target, source);
  return target;
}

function launch(suites, timeoutMs = 2000) {
  return spawnSync(
    NODE,
    [LAUNCHER, "--timeout-ms", String(timeoutMs), ...suites.flatMap((file) => ["--suite", file])],
    {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 10000,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "NODE_TEST_CONTEXT")),
    },
  );
}

test("runs a clean suite to natural completion", async () => {
  await withSuites(async (directory) => {
    const clean = await suite(directory, "clean.test.mjs", 'import test from "node:test"; test("passes", () => {});\n');
    const result = launch([clean]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /clean\.test\.mjs: passed/u);
  });
});

test("fails a suite that passes assertions but leaves a referenced timer alive", async () => {
  await withSuites(async (directory) => {
    const leaking = await suite(
      directory,
      "leaking.test.mjs",
      'import test from "node:test"; test("passes before leak", () => {}); setInterval(() => {}, 1000);\n',
    );
    const result = launch([leaking], 300);
    assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /leaking\.test\.mjs: exceeded 300 ms/u);
    assert.match(result.stderr, /Interrupted while running/u);
  });
});

test("bounds retained diagnostic output from a noisy failed suite", async () => {
  await withSuites(async (directory) => {
    const noisy = await suite(
      directory,
      "noisy.test.mjs",
      'import test from "node:test"; process.stderr.write("noise-marker\\n".repeat(30000)); test("fails", () => { throw new Error("expected failure"); });\n',
    );
    const result = launch([noisy]);
    assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /noisy\.test\.mjs: exited 1/u);
    assert.match(result.stderr, /noise-marker/u);
    assert.ok(result.stderr.length < 20000, `diagnostic was ${result.stderr.length} characters`);
  });
});

test("propagates an ordinary suite failure", async () => {
  await withSuites(async (directory) => {
    const failing = await suite(
      directory,
      "failing.test.mjs",
      'import test from "node:test"; test("fails", () => { throw new Error("ordinary failure"); });\n',
    );
    const result = launch([failing]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /failing\.test\.mjs: exited 1/u);
    assert.match(result.stderr, /ordinary failure/u);
  });
});
