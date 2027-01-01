import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIAGNOSTIC_LIMIT = 8 * 1024;
const DEFAULT_SUITES = [
  "tests/engineering/fixture-drag-transfer.test.mjs",
  "tests/engineering/fixture-file-drop.test.mjs",
  "tests/engineering/fixture-page-freeze.test.mjs",
  "tests/engineering/fixture-partition-calendar.test.mjs",
  "tests/engineering/fixture-sdk-instance-scope.test.mjs",
  "tests/engineering/fixture-sdk-navigation.test.mjs",
  "tests/engineering/fixture-sdk-subscription-delay.test.mjs",
  "tests/engineering/fixture-storage-quota.test.mjs",
  "tests/engineering/fixture-worker-channel.test.mjs",
  "tests/engineering/http-response.test.mjs",
  "tests/engineering/import-assets.test.mjs",
  "tests/engineering/support-hook-isolation.test.mjs",
];

function usage() {
  return "Usage: node scripts/verification/run_fixture_leaks.mjs [--node PATH] [--timeout-ms N] [--suite PATH ...]";
}

function parseArgs(args) {
  let node = process.execPath;
  let timeoutMs = 30_000;
  const suites = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--node" || arg === "--timeout-ms" || arg === "--suite") {
      const value = args[++index];
      if (!value) throw new Error(`${arg} requires a value`);
      if (arg === "--node") node = value;
      else if (arg === "--suite") suites.push(value);
      else {
        if (!/^\d+$/u.test(value)) throw new Error("--timeout-ms must be a positive integer");
        timeoutMs = Number(value);
      }
    } else {
      throw new Error(`unexpected argument: ${arg}`);
    }
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) {
    throw new Error("--timeout-ms must be between 1 and 300000");
  }
  return { node, timeoutMs, suites: suites.length ? suites : DEFAULT_SUITES };
}

function appendBounded(previous, chunk) {
  const next = previous + chunk.toString("utf8");
  return next.length > DIAGNOSTIC_LIMIT ? next.slice(-DIAGNOSTIC_LIMIT) : next;
}

function runSuite(node, suite, timeoutMs) {
  return new Promise((resolve) => {
    const relative = path.relative(ROOT, suite) || path.basename(suite);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    const child = spawn(node, ["--test", "--test-reporter=tap", suite], {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const deadline = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 250).unref();
    }, timeoutMs);
    child.stdout.on("data", (chunk) => { stdout = appendBounded(stdout, chunk); });
    child.stderr.on("data", (chunk) => { stderr = appendBounded(stderr, chunk); });
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      resolve({ relative, code: 1, timedOut: false, stdout, stderr: `${stderr}${error.message}\n` });
    });
    child.once("close", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      resolve({ relative, code: code ?? 1, signal, timedOut, stdout, stderr });
    });
  });
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n${usage()}\n`);
    return 2;
  }

  for (const entry of options.suites) {
    const suite = path.resolve(ROOT, entry);
    const result = await runSuite(options.node, suite, options.timeoutMs);
    if (result.timedOut) {
      process.stderr.write(`${result.relative}: exceeded ${options.timeoutMs} ms (suite did not exit naturally)\n`);
    } else if (result.code !== 0) {
      process.stderr.write(`${result.relative}: exited ${result.code}${result.signal ? ` (${result.signal})` : ""}\n`);
    } else {
      process.stdout.write(`${result.relative}: passed\n`);
      continue;
    }
    const diagnostics = `${result.stdout}${result.stderr}`.slice(-DIAGNOSTIC_LIMIT);
    if (diagnostics) process.stderr.write(`${diagnostics}${diagnostics.endsWith("\n") ? "" : "\n"}`);
    return result.timedOut ? 1 : (result.code > 0 && result.code < 256 ? result.code : 1);
  }
  return 0;
}

process.exitCode = await main();
