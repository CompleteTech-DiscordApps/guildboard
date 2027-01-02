import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  FixtureOrderError,
  runFixtureOrderCheck,
  runNodeTests,
} from "../../scripts/verification/node-fixture-order.mjs";

const NODE = process.execPath;
const TIMEOUT_MS = 2_000;

async function withSuites(t, files) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "guildboard-fixture-order-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const [name, source] of Object.entries(files)) {
    await writeFile(path.join(directory, name), source, { mode: 0o600 });
  }
  return { directory, testFiles: Object.keys(files) };
}

test("runs the explicit clock, ID, and fake Discord suites in both orders", async () => {
  const { forward, reverse } = await runFixtureOrderCheck({
    nodeExecutable: NODE,
    cwd: fileURLToPath(new URL("../../", import.meta.url)),
    timeoutMs: 30_000,
  });
  assert.ok(forward.testCount > 0);
  assert.equal(reverse.testCount, forward.testCount);
  assert.match(forward.args[0], /^--test$/);
  assert.ok(forward.args.includes("--test-isolation=none"));
  assert.deepEqual(reverse.registeredFiles, [...forward.registeredFiles].reverse());
});

test("the reverse order exposes a deliberately leaked global", async (t) => {
  const suites = await withSuites(t, {
    "reads-global.test.mjs": `import assert from "node:assert/strict";\nimport test from "node:test";\ntest("reader expects a clean process", () => { assert.equal(globalThis.__fixtureOrderLeak, undefined); });\n`,
    "writes-global.test.mjs": `import test from "node:test";\ntest("writer", () => { globalThis.__fixtureOrderLeak = true; });\n`,
  });
  await assert.rejects(
    runFixtureOrderCheck({
      nodeExecutable: NODE,
      cwd: suites.directory,
      testFiles: suites.testFiles,
    }),
    (error) => {
      assert.ok(error instanceof FixtureOrderError);
      assert.equal(error.result.code, 1);
      assert.ok(error.result.testCount > 0);
      return true;
    },
  );
});

test("rejects an empty suite even when Node exits successfully", async (t) => {
  const suites = await withSuites(t, { "empty.test.mjs": "export {};\n" });
  const result = await runNodeTests({
    nodeExecutable: NODE,
    cwd: suites.directory,
    testFiles: suites.testFiles,
    timeoutMs: TIMEOUT_MS,
  });
  assert.equal(result.code, 0);
  assert.equal(result.testCount, 0);
  await assert.rejects(
    runFixtureOrderCheck({
      nodeExecutable: NODE,
      cwd: suites.directory,
      testFiles: suites.testFiles,
      timeoutMs: TIMEOUT_MS,
    }),
    (error) =>
      error instanceof FixtureOrderError && /did not execute any tests/.test(error.message),
  );
});

test("propagates a failing suite and its nonzero status", async (t) => {
  const suites = await withSuites(t, {
    "failure.test.mjs": `import assert from "node:assert/strict";\nimport test from "node:test";\ntest("fails", () => assert.equal(1, 2));\n`,
  });
  await assert.rejects(
    runFixtureOrderCheck({
      nodeExecutable: NODE,
      cwd: suites.directory,
      testFiles: suites.testFiles,
      timeoutMs: TIMEOUT_MS,
    }),
    (error) => {
      assert.ok(error instanceof FixtureOrderError);
      assert.equal(error.result.code, 1);
      assert.match(error.result.stdout, /not ok/);
      return true;
    },
  );
});

test("kills and reports a timed out child process", async (t) => {
  const suites = await withSuites(t, {
    "hang.test.mjs": `import test from "node:test";\ntest("keeps the process open", () => { setInterval(() => {}, 1_000); });\n`,
  });
  await assert.rejects(
    runFixtureOrderCheck({
      nodeExecutable: NODE,
      cwd: suites.directory,
      testFiles: suites.testFiles,
      timeoutMs: 100,
    }),
    (error) => error instanceof FixtureOrderError && error.result.timedOut,
  );
});
