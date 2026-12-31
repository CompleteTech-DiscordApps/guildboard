import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const childEnvironment = { ...process.env };
delete childEnvironment.NODE_TEST_CONTEXT;
const suites = [
  "tests/engineering/t12-test-clock-ids.test.mjs",
  "tests/engineering/t12-fake-discord.test.mjs",
  "tests/engineering/verify-reconnect.test.mjs",
];

const missing = suites.filter((suite) => !existsSync(path.join(repositoryRoot, suite)));
if (missing.length > 0) {
  process.stderr.write(`Missing required test suite(s): ${missing.join(", ")}\n`);
  process.exitCode = 1;
} else {
  const child = spawn(
    process.execPath,
    ["--test", "--test-concurrency=1", "--test-reporter=tap", ...suites],
    { cwd: repositoryRoot, env: childEnvironment, stdio: ["inherit", "pipe", "pipe"] },
  );

  let stdout = "";
  let interrupted = false;
  let stopTimer;

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
    process.stdout.write(chunk);
  });
  child.stderr.pipe(process.stderr);
  child.once("error", (error) => {
    process.stderr.write(`Could not start Node test runner: ${error.message}\n`);
    process.exitCode = 1;
  });

  const forwardSignal = (signal) => {
    if (interrupted) return;
    interrupted = true;
    child.kill(signal);
    stopTimer = setTimeout(() => child.kill("SIGKILL"), 2_000);
    stopTimer.unref();
  };
  process.once("SIGINT", () => forwardSignal("SIGINT"));
  process.once("SIGTERM", () => forwardSignal("SIGTERM"));

  child.once("close", (code) => {
    if (stopTimer) clearTimeout(stopTimer);
    const passedTests = stdout.match(/^# pass (\d+)\s*$/m);
    const suiteWrappers = [...stdout.matchAll(/^# Subtest: (tests\/engineering\/[^\r\n]+)\r?$/gm)].length;
    const executedTests = passedTests ? Number(passedTests[1]) - suiteWrappers : 0;
    if (interrupted || code !== 0 || executedTests <= 0) {
      process.exitCode = code === 0 ? 1 : (code ?? 1);
    }
  });
}
