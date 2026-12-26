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
