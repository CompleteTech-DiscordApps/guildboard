import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const NODE_TEST_FILES = Object.freeze([
  "tests/engineering/t12-test-clock-ids.test.mjs",
  "tests/engineering/clock-terminal-intervals.test.mjs",
  "tests/engineering/fake-authority-clock.test.mjs",
  "tests/engineering/fake-discord-multi-session.test.mjs",
  "tests/engineering/t12-fake-discord.test.mjs",
]);
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

export class FixtureOrderError extends Error {
  constructor(message, result) {
    super(message);
    this.name = "FixtureOrderError";
    this.result = result;
  }
}

function validateRunOptions({ nodeExecutable, cwd, testFiles, timeoutMs }) {
  if (typeof nodeExecutable !== "string" || nodeExecutable.length === 0) {
    throw new TypeError("nodeExecutable must be a non-empty path");
  }
  if (typeof cwd !== "string" || cwd.length === 0) {
    throw new TypeError("cwd must be a non-empty path");
  }
  if (
    !Array.isArray(testFiles) ||
    testFiles.length === 0 ||
    testFiles.some((file) => typeof file !== "string" || file.length === 0)
  ) {
    throw new TypeError("testFiles must contain at least one path");
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new RangeError(`timeoutMs must be between 1 and ${MAX_TIMEOUT_MS}`);
  }
}

function summarizeTap(output) {
  const matches = [...output.matchAll(/^# tests (\d+)\s*$/gm)];
  // Node counts the one import bootstrap module as a test file in TAP's summary.
  return matches.length === 0 ? undefined : Math.max(0, Number(matches.at(-1)[1]) - 1);
}

export async function runNodeTests({
  nodeExecutable = process.execPath,
  cwd = REPO_ROOT,
  testFiles = NODE_TEST_FILES,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  validateRunOptions({ nodeExecutable, cwd, testFiles, timeoutMs });
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "guildboard-node-fixture-order-"));
  const entrypoint = path.join(temporaryDirectory, "run-suites.mjs");
  try {
    const imports = testFiles
      .map((file) => `await import(${JSON.stringify(pathToFileURL(path.resolve(cwd, file)).href)});`)
      .join("\n");
    await writeFile(entrypoint, `${imports}\n`, { mode: 0o600 });

    return await new Promise((resolve) => {
      const args = [
        "--test",
        "--test-isolation=none",
        "--test-concurrency=1",
        "--test-reporter=tap",
        entrypoint,
      ];
      let child;
      let stdout = "";
      let stderr = "";
      let outputTooLarge = false;
      let timedOut = false;
      let spawnError;
      let settled = false;
      let timeout;
      const childEnv = { ...process.env };
      delete childEnv.NODE_TEST_CONTEXT;

      const finish = (code, signal) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        const output = `${stdout}${stderr}`;
        resolve({
          args,
          registeredFiles: [...testFiles],
          code,
          signal,
          timedOut,
          outputTooLarge,
          spawnError,
          testCount: summarizeTap(output),
          stdout,
          stderr,
        });
      };

      try {
        child = spawn(nodeExecutable, args, {
          cwd,
          env: childEnv,
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
      } catch (error) {
        resolve({
          args,
          registeredFiles: [...testFiles],
          code: null,
          signal: null,
          timedOut: false,
          outputTooLarge: false,
          spawnError: error,
          testCount: undefined,
          stdout: "",
          stderr: "",
        });
        return;
      }

      const append = (stream, chunk) => {
        if (
          Buffer.byteLength(stdout) + Buffer.byteLength(stderr) + Buffer.byteLength(chunk) >
          MAX_OUTPUT_BYTES
        ) {
          outputTooLarge = true;
          child.kill("SIGKILL");
          return;
        }
        if (stream === "stdout") stdout += chunk;
        else stderr += chunk;
      };

      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk) => append("stdout", chunk));
      child.stderr.on("data", (chunk) => append("stderr", chunk));
      child.on("error", (error) => {
        spawnError = error;
      });
      child.on("close", (code, signal) => finish(code, signal));

      timeout = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, timeoutMs);
      timeout.unref();
    });
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

function assertSuccessfulRun(label, result) {
  if (result.timedOut) throw new FixtureOrderError(`${label} timed out`, result);
  if (result.outputTooLarge) {
    throw new FixtureOrderError(`${label} exceeded the output limit`, result);
  }
  if (result.spawnError) {
    throw new FixtureOrderError(`${label} could not start: ${result.spawnError.message}`, result);
  }
  if (result.code !== 0) {
    throw new FixtureOrderError(`${label} failed with exit code ${result.code}`, result);
  }
  if (!Number.isSafeInteger(result.testCount) || result.testCount < 1) {
    throw new FixtureOrderError(`${label} did not execute any tests`, result);
  }
}

export async function runFixtureOrderCheck(options = {}) {
  const testFiles = options.testFiles ?? NODE_TEST_FILES;
  const forward = await runNodeTests({ ...options, testFiles });
  assertSuccessfulRun("forward fixture order", forward);
  const reverse = await runNodeTests({ ...options, testFiles: [...testFiles].reverse() });
  assertSuccessfulRun("reverse fixture order", reverse);
  return { forward, reverse };
}

function formatFailure(error) {
  const details = error.result ? `${error.result.stdout}${error.result.stderr}`.trim() : "";
  return details ? `${error.message}\n${details}` : error.message;
}

async function main() {
  if (Number(process.versions.node.split(".")[0]) !== 24) {
    throw new Error(`Node 24 is required; running ${process.versions.node}`);
  }
  const { forward, reverse } = await runFixtureOrderCheck();
  process.stdout.write(
    `Fixture order check passed: ${forward.testCount} tests forward, ${reverse.testCount} tests reversed.\n`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(`${formatFailure(error)}\n`);
    process.exitCode = 1;
  });
}
