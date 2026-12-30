import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const script = path.resolve("scripts/engineering/compare-builds.mjs");
const node = process.env.GB_TEST_NODE || process.execPath;
const digest = (letter) => letter.repeat(64);

function manifest(overrides = {}) {
  return {
    format: 1,
    rootVersion: "1.2.3",
    versions: { "@guildboard/api": "1.2.3", "@guildboard/activity": "1.2.3" },
    inputs: { "package.json": digest("a"), "scripts/engineering/build.mjs": digest("b") },
    outputs: { "apps/api/dist/index.js": digest("c"), "engineering-build/activity/app.js": digest("d") },
    ...overrides,
  };
}

function fixture(t, left, right) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gb-compare-builds-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const paths = [
    path.join(root, "left", "manifest.json"),
    path.join(root, "right", "manifest.json"),
  ];
  fs.mkdirSync(path.dirname(paths[0]), { recursive: true });
  fs.mkdirSync(path.dirname(paths[1]), { recursive: true });
  if (left !== null) fs.writeFileSync(paths[0], JSON.stringify(left));
  if (right !== null) fs.writeFileSync(paths[1], JSON.stringify(right));
  return paths;
}

function run(paths) {
  return spawnSync(node, [script, ...paths], { encoding: "utf8" });
}

function report(result) {
  assert.equal(result.stderr, "");
  return JSON.parse(result.stdout);
}

test("key order does not change a comparison and output is stable", (t) => {
  const left = manifest();
  const right = {
    outputs: Object.fromEntries(Object.entries(left.outputs).reverse()),
    inputs: Object.fromEntries(Object.entries(left.inputs).reverse()),
    versions: Object.fromEntries(Object.entries(left.versions).reverse()),
    rootVersion: left.rootVersion,
    format: left.format,
  };
  const paths = fixture(t, left, right);
  const first = run(paths);
  const second = run(paths);
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(report(first), report(second));
  assert.equal(report(first).status, "identical");
});

test("one changed bundle is reported as differing output under identical inputs", (t) => {
  const left = manifest();
  const right = manifest({
    outputs: { ...left.outputs, "engineering-build/activity/app.js": digest("e") },
  });
  const result = run(fixture(t, left, right));
  assert.equal(result.status, 1, result.stderr);
  const value = report(result);
  assert.equal(value.status, "different");
  assert.equal(value.outputs.basis, "identical-inputs");
  assert.deepEqual(value.outputs.changed, ["engineering-build/activity/app.js"]);
});

test("workspace version drift is visible independently of output equality", (t) => {
  const left = manifest();
  const right = manifest({ versions: { ...left.versions, "@guildboard/api": "1.2.4" } });
  const result = run(fixture(t, left, right));
  assert.equal(result.status, 1, result.stderr);
  const value = report(result);
  assert.deepEqual(value.versions.changed, ["@guildboard/api"]);
  assert.equal(value.outputs.basis, "identical-inputs");
  assert.deepEqual(value.outputs.unchanged, Object.keys(left.outputs).sort());
});

test("manifest format drift is reported as a difference", (t) => {
  const result = run(fixture(t, manifest(), manifest({ format: 2 })));
  assert.equal(result.status, 1, result.stderr);
  const value = report(result);
  assert.deepEqual(value.format, { left: 1, right: 2, changed: true });
});

test("complete map differences separate added, removed and changed paths", (t) => {
  const left = manifest();
  const right = manifest({
    inputs: { "package.json": digest("a"), "new-input.json": digest("f") },
    outputs: { "apps/api/dist/index.js": digest("c"), "new-bundle.js": digest("e") },
  });
  const result = run(fixture(t, left, right));
  assert.equal(result.status, 1, result.stderr);
  const value = report(result);
  assert.deepEqual(value.inputs.added, ["new-input.json"]);
  assert.deepEqual(value.inputs.removed, ["scripts/engineering/build.mjs"]);
  assert.deepEqual(value.inputs.changed, []);
  assert.deepEqual(value.outputs.added, ["new-bundle.js"]);
  assert.deepEqual(value.outputs.removed, ["engineering-build/activity/app.js"]);
  assert.equal(value.outputs.basis, "different-inputs");
});

test("changed input hashes are reported and prevent output equivalence claims", (t) => {
  const left = manifest();
  const right = manifest({ inputs: { ...left.inputs, "package.json": digest("f") } });
  const result = run(fixture(t, left, right));
  assert.equal(result.status, 1, result.stderr);
  const value = report(result);
  assert.deepEqual(value.inputs.changed, ["package.json"]);
  assert.equal(value.outputs.basis, "different-inputs");
  assert.deepEqual(value.outputs.changed, []);
});

test("a missing published manifest is inconclusive even when manifest.pending exists", (t) => {
  const paths = fixture(t, null, manifest());
  fs.writeFileSync(path.join(path.dirname(paths[0]), "manifest.pending"), JSON.stringify(manifest()));
  const result = run(paths);
  assert.equal(result.status, 2);
  const value = report(result);
  assert.equal(value.status, "inconclusive");
  assert.equal(value.error.code, "manifest_unavailable");
  assert.equal(value.error.side, "left");
  assert.doesNotMatch(result.stdout, /manifest\.pending/);
});

test("a pending file is never accepted as a published manifest", (t) => {
  const paths = fixture(t, manifest(), manifest());
  const pending = path.join(path.dirname(paths[0]), "manifest.pending");
  fs.writeFileSync(pending, JSON.stringify(manifest()));
  const result = run([pending, paths[1]]);
  assert.equal(result.status, 2);
  assert.equal(report(result).error.code, "invalid_manifest");
});

test("incomplete manifests fail closed", (t) => {
  const paths = fixture(t, manifest({ outputs: {} }), manifest());
  const result = run(paths);
  assert.equal(result.status, 2);
  assert.equal(report(result).error.code, "invalid_manifest");
});

test("malformed manifest contents are not echoed in diagnostics", (t) => {
  const paths = fixture(t, manifest(), manifest());
  fs.writeFileSync(paths[0], '{"private":"sensitive fixture value"');
  const result = run(paths);
  assert.equal(result.status, 2);
  assert.equal(report(result).error.code, "invalid_manifest");
  assert.doesNotMatch(result.stdout, /sensitive fixture value/);
  assert.doesNotMatch(result.stderr, /sensitive fixture value/);
});

test("unsafe format and invalid digest are inconclusive", (t) => {
  const paths = fixture(t, manifest({ format: 0 }), manifest({ inputs: { "package.json": "bad" } }));
  const result = run(paths);
  assert.equal(result.status, 2);
  assert.equal(report(result).error.code, "invalid_manifest");
});
