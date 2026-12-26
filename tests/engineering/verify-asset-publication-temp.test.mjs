import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

test("asset publication suite uses ENGINEERING_TEST_TMP when TMPDIR is missing", (t) => {
  const root = mkdtempSync(
    path.join(process.env.ENGINEERING_TEST_TMP || os.tmpdir(), "asset-temp-"),
  );
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, ENGINEERING_TEST_TMP: root, TMPDIR: path.join(root, "missing") };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(
    process.execPath,
    ["--test", "tests/engineering/verify-asset-publication.test.mjs"],
    {
      encoding: "utf8",
      env,
    },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
