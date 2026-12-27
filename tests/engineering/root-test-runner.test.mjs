import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const runner = path.resolve("scripts/engineering/test.mjs");

test("discovers new suites, reports coverage and propagates failures", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guildboard-root-test-"));
  try {
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ scripts: { build: 'node -e ""' } }),
    );
    fs.mkdirSync(path.join(dir, "nested"));
    const suite = path.join(dir, "nested", "new.test.mjs");
    fs.writeFileSync(
      suite,
      'import { test } from "node:test"; test("new suite marker", () => {});',
    );
    const run = () => spawnSync(process.execPath, [runner], { cwd: dir, encoding: "utf8" });
    const passed = run();
    assert.equal(passed.status, 0, passed.stderr + passed.stdout);
    assert.match(passed.stdout, /new suite marker/);
    assert.match(passed.stdout, /coverage/i);
    fs.writeFileSync(
      suite,
      'import { test } from "node:test"; test("failing marker", () => { throw Error("expected failure"); });',
    );
    const failed = run();
    assert.notEqual(failed.status, 0);
    assert.match(failed.stdout + failed.stderr, /expected failure/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

for (const name of ["routes/[boardId]/board.test.mjs", "nested/network-test-v1.0.mjs"]) {
  test(`runs literal discovered suite ${name}`, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guildboard-root-test-"));
    try {
      fs.writeFileSync(
        path.join(dir, "package.json"),
        JSON.stringify({ scripts: { build: 'node -e ""' } }),
      );
      fs.writeFileSync(
        path.join(dir, "control.test.mjs"),
        'import { test } from "node:test"; test("control", () => {});',
      );
      const suite = path.join(dir, name);
      fs.mkdirSync(path.dirname(suite), { recursive: true });
      fs.writeFileSync(
        suite,
        'import { test } from "node:test"; test("discovery failure marker", () => { throw Error("discovered failure"); });',
      );
      const result = spawnSync(process.execPath, [runner], { cwd: dir, encoding: "utf8" });
      assert.notEqual(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stdout + result.stderr, /discovered failure/);
      assert.match(result.stdout, /coverage/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("documented setup installs the standalone database dependencies before root tests", () => {
  const lines = fs.readFileSync("docs/development.md", "utf8").split("\n");
  const install = lines.indexOf("npm ci --ignore-scripts --prefix database");
  assert.ok(install >= 0 && install < lines.indexOf("npm test"));
});
