import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

test("engineering runs the policy sequence without a prior workspace build", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gb-policy-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const file of [
    "package.json",
    "tsconfig.base.json",
    "packages/auth/package.json",
    "packages/auth/tsconfig.json",
    "packages/auth/src",
    "tests/support",
    "tests/engineering/policy-recheck-sequences.test.mjs",
  ]) {
    fs.cpSync(file, path.join(dir, file), { recursive: true });
  }

  // Share the toolchain but resolve auth only from the unbuilt fixture.
  fs.mkdirSync(path.join(dir, "node_modules/@guildboard"), { recursive: true });
  for (const name of [".bin", "@types"]) {
    fs.symlinkSync(
      path.resolve("node_modules", name),
      path.join(dir, "node_modules", name),
      "junction",
    );
  }
  fs.symlinkSync(
    path.join(dir, "packages/auth"),
    path.join(dir, "node_modules/@guildboard/auth"),
    "junction",
  );

  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync("npm", ["run", "test:engineering"], { cwd: dir, env, encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /rechecks an edit/);
});
