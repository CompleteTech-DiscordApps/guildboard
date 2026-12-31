import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const checker = path.join(root, "scripts/verification/check-workspace-output.mjs");
const digest = (data) => createHash("sha256").update(data).digest("hex");

function fixture(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gb-workspace-output-"));
  const outputs = {};
  for (const [name, data] of Object.entries(files)) {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, data);
    outputs[name] = digest(data);
  }
  fs.mkdirSync(path.join(dir, "engineering-build"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "engineering-build/manifest.json"),
    JSON.stringify({ format: 1, outputs }, null, 2),
  );
  return dir;
}

function check(dir) {
  return spawnSync(process.execPath, [checker], { cwd: dir, encoding: "utf8" });
}

function clean(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

test("accepts sibling imports, re-exports, cycles, packages, builtins and nonliteral imports", () => {
  const dir = fixture({
    "packages/a/dist/a.js": [
      'import "./b.js";',
      'export { value } from "./c.js";',
      'import("./b.js");',
      'import("./" + "b.js");',
      'import "node:fs";',
      'import "@guildboard/contracts";',
    ].join("\n"),
    "packages/a/dist/b.js": 'export { value } from "./a.js";\n',
    "packages/a/dist/c.js": "export const value = 1;\n",
  });
  try {
    const result = check(dir);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  } finally {
    clean(dir);
  }
});

test("rejects a relative target missing from the manifest", () => {
  const dir = fixture({ "packages/a/dist/a.js": 'import "./missing.js";\n' });
  try {
    const result = check(dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr + result.stdout, /missing/i);
  } finally {
    clean(dir);
  }
});

test("rejects a target that exists on disk but is stale or omitted from the manifest", () => {
  const dir = fixture({ "packages/a/dist/a.js": 'import "./b.js";\n' });
  try {
    fs.writeFileSync(path.join(dir, "packages/a/dist/b.js"), "export {};\n");
    const result = check(dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr + result.stdout, /manifest|output/i);
  } finally {
    clean(dir);
  }
});

test("rejects a manifested output whose bytes have changed", () => {
  const dir = fixture({
    "packages/a/dist/a.js": 'import "./b.js";\n',
    "packages/a/dist/b.js": "export {};\n",
  });
  try {
    fs.writeFileSync(path.join(dir, "packages/a/dist/b.js"), "export const stale = true;\n");
    const result = check(dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr + result.stdout, /digest|hash|bytes|manifest/i);
  } finally {
    clean(dir);
  }
});

test("rejects wrong casing in a relative target", () => {
  const dir = fixture({
    "packages/a/dist/a.js": 'import "./B.js";\n',
    "packages/a/dist/b.js": "export {};\n",
  });
  try {
    const result = check(dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr + result.stdout, /case|missing|target/i);
  } finally {
    clean(dir);
  }
});
