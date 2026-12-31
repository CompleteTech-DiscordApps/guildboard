import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const audit = path.join(root, "scripts/engineering/workspace-script-audit.mjs");
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gb-workspace-audit-"));
  writePackage(dir, {
    name: "root-fixture",
    workspaces: ["packages/*"],
    scripts: { top: "npm run build --workspace @fixture/a && npm run check --prefix packages/b" },
  });
  writePackage(path.join(dir, "packages/a"), {
    name: "@fixture/a",
    scripts: { build: "echo safe && npm run check --workspace @fixture/b" },
  });
  writePackage(path.join(dir, "packages/b"), {
    name: "@fixture/b",
    scripts: { check: "node -e 'not executed'" },
  });
  return dir;
}
function writePackage(dir, manifest) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}
function run(dir) {
  return spawnSync(process.execPath, [audit], { cwd: dir, encoding: "utf8" });
}
function clean(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

test("actual root manifest graph passes without executing package scripts", () => {
  const result = run(root);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /workspace script audit passed/i);
});

test("temporary monorepo resolves workspace selectors, prefix paths, and nested calls", () => {
  const dir = fixture();
  try {
    const result = run(dir);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /3 manifests/);
    assert.match(result.stdout, /3 script references/);
  } finally {
    clean(dir);
  }
});

test("missing workspace and renamed target script are reported", () => {
  const dir = fixture();
  try {
    const rootManifest = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    rootManifest.scripts.top = "npm run build --workspace @fixture/missing";
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(rootManifest));
    const missing = run(dir);
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /workspace.*@fixture\/missing/i);

    rootManifest.scripts.top = "npm run renamed --workspace @fixture/a";
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(rootManifest));
    const renamed = run(dir);
    assert.notEqual(renamed.status, 0);
    assert.match(renamed.stderr, /script.*renamed/i);
  } finally {
    clean(dir);
  }
});

test("prefixes require a local manifest, and short workspace selectors resolve", () => {
  const dir = fixture();
  try {
    const rootManifest = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    rootManifest.scripts.top = "npm run check --prefix packages/missing";
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(rootManifest));
    const missing = run(dir);
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /missing package manifest.*packages\/missing/i);

    rootManifest.scripts.top = "npm run build -w @fixture/a";
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(rootManifest));
    const selected = run(dir);
    assert.equal(selected.status, 0, selected.stderr || selected.stdout);
  } finally {
    clean(dir);
  }
});

test("cycles among resolvable script calls identify the full cycle", () => {
  const dir = fixture();
  try {
    writePackage(path.join(dir, "packages/b"), {
      name: "@fixture/b",
      scripts: { check: "npm run build --workspace @fixture/a" },
    });
    const result = run(dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /cycle/i);
    assert.match(result.stderr, /@fixture\/a:build/);
    assert.match(result.stderr, /@fixture\/b:check/);
  } finally {
    clean(dir);
  }
});

test("dynamic npm run syntax is identified and unrelated shell text is ignored", () => {
  const dir = fixture();
  try {
    const a = JSON.parse(fs.readFileSync(path.join(dir, "packages/a/package.json"), "utf8"));
    a.scripts.build = 'echo "npm run imaginary"; npm run "$TARGET" --workspace @fixture/b';
    fs.writeFileSync(path.join(dir, "packages/a/package.json"), JSON.stringify(a));
    const result = run(dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /unsupported dynamic.*npm run/i);
    assert.doesNotMatch(result.stderr, /imaginary/);
  } finally {
    clean(dir);
  }
});

test("duplicate workspace names are rejected as ambiguous", () => {
  const dir = fixture();
  try {
    writePackage(path.join(dir, "packages/other"), {
      name: "@fixture/a",
      scripts: { build: "true" },
    });
    const result = run(dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /workspace name.*@fixture\/a.*not unique/i);
  } finally {
    clean(dir);
  }
});
