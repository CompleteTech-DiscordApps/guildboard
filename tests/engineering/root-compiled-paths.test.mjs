import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const runner = path.resolve("scripts/engineering/test.mjs");

function createTree({ suites, failBuild = null, omitCompiled = null }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guildboard-compiled-paths-"));
  const config = { suites, failBuild, omitCompiled };
  fs.writeFileSync(path.join(dir, "fixture.json"), JSON.stringify(config));
  for (const item of suites) {
    const source = path.join(dir, item.file);
    fs.mkdirSync(path.dirname(source), { recursive: true });
    fs.writeFileSync(source, "export {};\n");
  }
  fs.writeFileSync(
    path.join(dir, "fake-npm.mjs"),
    `import fs from "node:fs";
import path from "node:path";
const config = JSON.parse(fs.readFileSync("fixture.json", "utf8"));
const args = process.argv.slice(2);
const isDatabase = args[0] === "--prefix" && args[1] === "database";
const log = path.join(process.cwd(), "build-calls.log");
fs.appendFileSync(log, (isDatabase ? "database" : "root") + "\\n");
if (config.failBuild === (isDatabase ? "database" : "root")) process.exit(23);
for (const suite of config.suites) {
  if (suite.database !== isDatabase || suite.file === config.omitCompiled) continue;
  const target = path.join(process.cwd(), suite.compiled);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, "import { test } from \\\"node:test\\\"; test(" + JSON.stringify(suite.marker) + ", () => {});\\n");
}
`,
  );
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  const npm = path.join(bin, "npm");
  fs.writeFileSync(npm, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} "${path.join(dir, "fake-npm.mjs")}" "$@"\n`);
  fs.chmodSync(npm, 0o755);
  return dir;
}

function runTree(dir) {
  return spawnSync(process.execPath, [runner], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, PATH: `${path.join(dir, "bin")}:${process.env.PATH}` },
  });
}

function buildCalls(dir) {
  return fs.existsSync(path.join(dir, "build-calls.log"))
    ? fs.readFileSync(path.join(dir, "build-calls.log"), "utf8").trim().split("\n")
    : [];
}

function suite(file, compiled, marker, database = false) {
  return { file, compiled, marker, database };
}

test("runs each compiled app, package and database TypeScript suite once, including nested paths", () => {
  const suites = [
    suite("apps/sample/test/nested/app.test.ts", "apps/sample/dist/test/nested/app.test.js", "app nested marker"),
    suite("packages/sample/test/nested/package.test.ts", "packages/sample/dist/test/nested/package.test.js", "package nested marker"),
    suite("database/test/nested/database.test.ts", "database/dist/test/nested/database.test.js", "database nested marker", true),
  ];
  const dir = createTree({ suites });
  try {
    for (const ignored of ["apps/sample/dist/copied.test.js", "coverage/copied.test.js"]) {
      const target = path.join(dir, ignored);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, 'import { test } from "node:test"; test("ignored copy marker", () => {});');
    }
    const result = runTree(dir);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    for (const { marker } of suites) {
      assert.equal(result.stdout.split(marker).length - 1, 1, result.stdout);
    }
    assert.equal(result.stdout.includes("ignored copy marker"), false, result.stdout);
    assert.deepEqual(buildCalls(dir), ["root", "database"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("requests the standalone database build only when a database TypeScript test exists", () => {
  const suites = [
    suite("apps/sample/test/app.test.ts", "apps/sample/dist/test/app.test.js", "app only marker"),
    suite("packages/sample/test/package.test.ts", "packages/sample/dist/test/package.test.js", "package only marker"),
  ];
  const dir = createTree({ suites });
  try {
    const result = runTree(dir);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(result.stdout.split("app only marker").length - 1, 1, result.stdout);
    assert.equal(result.stdout.split("package only marker").length - 1, 1, result.stdout);
    assert.deepEqual(buildCalls(dir), ["root"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("fails when a discovered TypeScript test has no compiled counterpart", () => {
  const missing = suite("apps/sample/test/nested/missing.test.ts", "apps/sample/dist/test/nested/missing.test.js", "missing marker");
  const dir = createTree({ suites: [missing], omitCompiled: missing.file });
  try {
    const result = runTree(dir);
    assert.notEqual(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stderr + result.stdout, /Missing compiled test for apps\/sample\/test\/nested\/missing\.test\.ts/);
    assert.deepEqual(buildCalls(dir), ["root"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("fails when either requested build fails", () => {
  for (const [failBuild, expectedCalls] of [["root", ["root"]], ["database", ["root", "database"]]]) {
    const databaseSuite = suite("database/test/db.test.ts", "database/dist/test/db.test.js", "database failure marker", true);
    const suites = failBuild === "database" ? [databaseSuite] : [];
    const dir = createTree({ suites, failBuild });
    try {
      const result = runTree(dir);
      assert.notEqual(result.status, 0, result.stderr + result.stdout);
      assert.deepEqual(buildCalls(dir), expectedCalls);
      assert.equal(result.stdout.includes("database failure marker"), false, result.stdout);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});
