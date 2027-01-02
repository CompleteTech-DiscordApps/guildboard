import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildRestrictedCommand,
  launchRestricted,
} from "../../scripts/verification/node-fixture-isolation.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RUNNER = path.join(REPO_ROOT, "scripts/verification/node-fixture-isolation.mjs");
const tempRoots = [];

function tempRoot() {
  const root = mkdtempSync(path.join(os.tmpdir(), "guildboard node fixture "));
  tempRoots.push(root);
  return root;
}

after(() => {
  for (const root of tempRoots) rmSync(root, { recursive: true, force: true });
});

function invoke(command, args, cwd) {
  return spawnSync(command, args, { cwd, encoding: "utf8", timeout: 30_000 });
}

test("runner selects only the clock/ID and fake Discord suites", () => {
  const invocation = buildRestrictedCommand();
  const suiteArgs = invocation.args.slice(invocation.args.indexOf("-e") + 2);
  assert.deepEqual(suiteArgs, [
    path.join(REPO_ROOT, "tests/engineering/t12-test-clock-ids.test.mjs"),
    path.join(REPO_ROOT, "tests/engineering/t12-fake-discord.test.mjs"),
  ]);
});

test("launcher resolves repository paths when called from a different cwd containing spaces", () => {
  const outside = tempRoot();
  const result = invoke(process.execPath, [RUNNER], outside);
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
});

test("launcher reports every missing required suite and exits unsuccessfully", () => {
  const root = tempRoot();
  const scripts = path.join(root, "scripts/verification");
  mkdirSync(scripts, { recursive: true });
  cpSync(RUNNER, path.join(scripts, "node-fixture-isolation.mjs"));

  const outside = tempRoot();
  const result = invoke(
    process.execPath,
    [path.join(scripts, "node-fixture-isolation.mjs")],
    outside,
  );
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing required Node fixture suite/);
  assert.match(result.stderr, /t12-test-clock-ids\.test\.mjs/);
  assert.match(result.stderr, /t12-fake-discord\.test\.mjs/);
});

test("restricted command allows required reads and refuses writes for synthetic suites", () => {
  const root = tempRoot();
  const suitePath = "tests/engineering/permission-probe.test.mjs";
  const suiteFile = path.join(root, suitePath);
  mkdirSync(path.dirname(suiteFile), { recursive: true });
  writeFileSync(path.join(root, "package.json"), '{"type":"module"}\n');
  writeFileSync(
    suiteFile,
    `import assert from "node:assert/strict";\nimport { readFileSync, writeFileSync } from "node:fs";\nimport { test } from "node:test";\ntest("permission fixture", () => {\n  assert.equal(readFileSync(new URL("../../package.json", import.meta.url), "utf8"), '{"type":"module"}\\n');\n  assert.throws(() => writeFileSync(new URL("./forbidden.fixture", import.meta.url), "denied"), { code: "ERR_ACCESS_DENIED" });\n});\n`,
  );

  const invocation = buildRestrictedCommand({ root, suites: [suitePath] });
  const result = invoke(invocation.command, invocation.args, tempRoot());
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
  assert.equal(readFileSync(path.join(root, "package.json"), "utf8"), '{"type":"module"}\n');
  assert.equal(existsSync(path.join(root, "tests/engineering/forbidden.fixture")), false);
});

test("restricted command propagates synthetic suite failures", () => {
  const root = tempRoot();
  const suitePath = "tests/engineering/failing.test.mjs";
  const suiteFile = path.join(root, suitePath);
  mkdirSync(path.dirname(suiteFile), { recursive: true });
  writeFileSync(path.join(root, "package.json"), '{"type":"module"}\n');
  writeFileSync(
    suiteFile,
    'import { test } from "node:test"; test("failure", () => { throw new Error("synthetic failure"); });\n',
  );

  const invocation = buildRestrictedCommand({ root, suites: [suitePath] });
  const result = invoke(invocation.command, invocation.args, tempRoot());
  assert.ifError(result.error);
  assert.equal(result.status, 1, `${result.stderr}\n${result.stdout}`);
});

test("launcher clears parent test context while enforcing permissions and propagating failures", () => {
  const root = tempRoot();
  const suitePath = "tests/engineering/combined-probe.test.mjs";
  const suiteFile = path.join(root, suitePath);
  const forbiddenFile = path.join(root, "tests/engineering/forbidden.fixture");
  mkdirSync(path.dirname(suiteFile), { recursive: true });
  writeFileSync(path.join(root, "package.json"), '{"type":"module"}\n');
  writeFileSync(
    suiteFile,
    `import assert from "node:assert/strict";\nimport { readFileSync, writeFileSync } from "node:fs";\nimport { test } from "node:test";\ntest("combined fixture", () => {\n  assert.equal(readFileSync(new URL("../../package.json", import.meta.url), "utf8"), '{"type":"module"}\\n');\n  assert.throws(() => writeFileSync(new URL("./forbidden.fixture", import.meta.url), "denied"), { code: "ERR_ACCESS_DENIED" });\n  throw new Error("synthetic combined failure");\n});\n`,
  );

  const invocation = buildRestrictedCommand({ root, suites: [suitePath] });
  const result = launchRestricted(invocation, (command, args, options) =>
    spawnSync(command, args, {
      ...options,
      env: { ...options.env, NODE_TEST_CONTEXT: "parent-test-context" },
      encoding: "utf8",
      stdio: "pipe",
      timeout: 30_000,
    }),
  );
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(result.status, 1, `${result.stderr}\n${result.stdout}`);
  assert.match(result.stdout, /combined fixture/);
  assert.match(result.stdout, /synthetic combined failure/);
  assert.equal(existsSync(forbiddenFile), false);
});

test("an unavailable Node executable is preserved as a launch error", () => {
  const root = tempRoot();
  const invocation = buildRestrictedCommand({
    root,
    suites: [],
    nodeBinary: path.join(root, "missing-node"),
  });
  const result = launchRestricted(invocation);
  assert.ok(result.error);
});
