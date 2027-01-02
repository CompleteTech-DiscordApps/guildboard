import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const suites = [
  "tests/engineering/clock-terminal-intervals.test.mjs",
  "tests/engineering/fake-authority-clock.test.mjs",
  "tests/engineering/t1-activity-reconnect.test.mjs",
];
const warningGuard =
  'process.on("warning", warning => { console.error("FAIL_PROCESS_WARNING:", warning.name + ": " + warning.message); process.exitCode = 1; });';

function signalTree(child, signal) {
  if (!child.pid) return;
  try {
    if (process.platform === "win32") process.kill(child.pid, signal);
    else process.kill(-child.pid, signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

function parseAccounting(output, suite) {
  const tests = Number(output.match(/^# tests (\d+)$/m)?.[1] ?? 0);
  const passed = Number(output.match(/^# pass (\d+)$/m)?.[1] ?? 0);
  const declaredCases = output
    .split("\n")
    .filter((line) => line.startsWith("# Subtest: ") && line !== `# Subtest: ${suite}`)
    .length;
  if (!tests || !Number.isInteger(tests) || !declaredCases) {
    throw new Error(`${suite}: missing nonempty test accounting\n${output}`);
  }
  if (!passed) throw new Error(`${suite}: no passing tests\n${output}`);
  return { tests, passed };
}

export async function runSuite({
  suite,
  node = process.execPath,
  timeoutMs = 20_000,
  killGraceMs = 500,
} = {}) {
  if (typeof suite !== "string" || !suite) throw new TypeError("suite must be a path");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
    throw new RangeError("timeoutMs must be a positive safe integer");
  }
  const suitePath = path.resolve(repositoryRoot, suite);
  const args = [
    "--unhandled-rejections=strict",
    "--trace-warnings",
    `--import=data:text/javascript,${encodeURIComponent(warningGuard)}`,
    "--test",
    "--test-reporter=tap",
    suitePath,
  ];
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(node, args, {
    cwd: repositoryRoot,
    detached: process.platform !== "win32",
    env,
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.on("data", (chunk) => (stderr += chunk));

  let timedOut = false;
  let killTimer;
  const timeout = setTimeout(() => {
    timedOut = true;
    signalTree(child, "SIGTERM");
    killTimer = setTimeout(() => signalTree(child, "SIGKILL"), killGraceMs);
    killTimer.unref();
  }, timeoutMs);
  timeout.unref();

  const outcome = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal }));
  }).finally(() => {
    clearTimeout(timeout);
    clearTimeout(killTimer);
  });

  const output = `${stdout}${stderr}`;
  if (timedOut) throw new Error(`${suite}: timed out after ${timeoutMs} ms\n${output}`);
  if (outcome.code !== 0) {
    const status = outcome.signal ? `signal ${outcome.signal}` : `code ${outcome.code}`;
    throw new Error(`${suite}: child exited with ${status}\n${output}`);
  }
  if (stderr.includes("FAIL_PROCESS_WARNING:")) {
    throw new Error(`${suite}: process warning treated as failure\n${output}`);
  }
  return parseAccounting(output, suite);
}

export async function runLane() {
  let totalTests = 0;
  for (const suite of suites) {
    const result = await runSuite({ suite });
    totalTests += result.tests;
    process.stdout.write(`${suite}: ${result.passed}/${result.tests} passing\n`);
  }
  if (!totalTests) throw new Error("clock race lane ran no tests");
  process.stdout.write(`Clock race lane passed: ${totalTests} tests across ${suites.length} isolated suites\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runLane().catch((error) => {
    process.stderr.write(`${error.stack ?? error}\n`);
    process.exitCode = 1;
  });
}
