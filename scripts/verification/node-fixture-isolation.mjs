#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..");
const SUITES = [
  "tests/engineering/t12-test-clock-ids.test.mjs",
  "tests/engineering/t12-fake-discord.test.mjs",
];

const CHILD_RUNNER = String.raw`
const { run } = require("node:test");
const { spec } = require("node:test/reporters");
let failed = false;
const stream = run({ files: process.argv.slice(1), isolation: "none" });
stream.on("test:fail", () => { failed = true; });
stream.on("error", (error) => {
  console.error(error);
  process.exitCode = 1;
});
stream.pipe(spec()).pipe(process.stdout);
stream.on("end", () => { if (failed) process.exitCode = 1; });
`;

const readAllowlist = (root) => [
  path.join(root, "package.json"),
  path.join(root, "tests/engineering/t12-test-clock-ids.test.mjs"),
  path.join(root, "tests/engineering/t12-fake-discord.test.mjs"),
  path.join(root, "tests/support/index.mjs"),
  path.join(root, "tests/support/clock.mjs"),
  path.join(root, "tests/support/ids.mjs"),
  path.join(root, "tests/support/discord.mjs"),
  path.join(root, "apps/activity/src/reconnect.ts"),
  path.join(root, "apps/api/src/audit-evidence.ts"),
];

export function buildRestrictedCommand({ root = REPO_ROOT, suites = SUITES, nodeBinary = process.execPath } = {}) {
  const absoluteRoot = path.resolve(root);
  const absoluteSuites = suites.map((suite) => path.resolve(absoluteRoot, suite));
  for (const suite of absoluteSuites) {
    const relative = path.relative(path.join(absoluteRoot, "tests"), suite);
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new TypeError("Test suites must stay under the repository tests directory");
    }
  }
  const allowedReads = [...readAllowlist(absoluteRoot), ...absoluteSuites];
  return {
    command: nodeBinary,
    args: [
      "--permission",
      ...allowedReads.map((file) => `--allow-fs-read=${file}`),
      "-e",
      CHILD_RUNNER,
      ...absoluteSuites,
    ],
    cwd: absoluteRoot,
  };
}

export function launchRestricted(invocation, spawn = spawnSync) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawn(invocation.command, invocation.args, {
    cwd: invocation.cwd,
    env,
    encoding: "utf8",
    stdio: "inherit",
  });
}

function main() {
  const missing = SUITES.filter((suite) => !existsSync(path.join(REPO_ROOT, suite)));
  if (missing.length) {
    console.error(`Missing required Node fixture suite(s): ${missing.join(", ")}`);
    process.exitCode = 1;
    return;
  }

  const invocation = buildRestrictedCommand();
  const result = launchRestricted(invocation);
  if (result.error) {
    console.error(`Could not launch restricted Node fixture runner: ${result.error.message}`);
    process.exitCode = 1;
  } else if (result.signal) {
    console.error(`Restricted Node fixture runner stopped by ${result.signal}`);
    process.exitCode = 1;
  } else {
    process.exitCode = result.status ?? 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
