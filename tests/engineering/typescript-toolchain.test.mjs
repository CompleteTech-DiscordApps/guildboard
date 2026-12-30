import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = new URL("../../", import.meta.url);

function copyNpmInstallInputs(destination) {
  cpSync(new URL("package.json", root), join(destination, "package.json"));
  cpSync(new URL("package-lock.json", root), join(destination, "package-lock.json"));

  const manifest = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
  for (const workspacePattern of manifest.workspaces) {
    const [parent, wildcard] = workspacePattern.split("/");
    assert.equal(wildcard, "*", `unsupported workspace pattern: ${workspacePattern}`);
    for (const entry of readdirSync(new URL(`${parent}/`, root), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const source = new URL(`${parent}/${entry.name}/package.json`, root);
      if (!existsSync(source)) continue;
      const targetDirectory = join(destination, parent, entry.name);
      mkdirSync(targetDirectory, { recursive: true });
      cpSync(source, join(targetDirectory, "package.json"));
    }
  }
}

function runIsolatedNpmCiDryRun({ makeManifestInconsistent = false } = {}) {
  const temporaryRoot = mkdtempSync(join(tmpdir(), "guildboard-npm-ci-"));
  let result;
  try {
    copyNpmInstallInputs(temporaryRoot);
    if (makeManifestInconsistent) {
      const workspaceManifestPath = join(temporaryRoot, "packages/config/package.json");
      const workspaceManifest = JSON.parse(readFileSync(workspaceManifestPath, "utf8"));
      workspaceManifest.version = "0.0.0-inconsistent";
      writeFileSync(workspaceManifestPath, `${JSON.stringify(workspaceManifest, null, 2)}\n`);
    }

    const args = ["ci", "--dry-run", "--ignore-scripts", "--offline", "--no-audit", "--no-fund"];
    const npm = process.env.npm_execpath;
    result = spawnSync(npm ? process.execPath : "npm", npm ? [npm, ...args] : args, {
      cwd: temporaryRoot,
      encoding: "utf8",
    });
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
  return { result, temporaryRoot };
}

test("npm accepts the locked compiler and lint peer dependencies in a disposable tree", () => {
  const { result, temporaryRoot } = runIsolatedNpmCiDryRun();
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(temporaryRoot), false, "successful dry run leaves no temporary tree");
});

test("npm rejects an inconsistent workspace manifest and removes the disposable tree", () => {
  const { result, temporaryRoot } = runIsolatedNpmCiDryRun({ makeManifestInconsistent: true });
  assert.ifError(result.error);
  assert.notEqual(result.status, 0, "inconsistent workspace manifest must fail npm ci");
  assert.equal(existsSync(temporaryRoot), false, "failed dry run leaves no temporary tree");
});

test("Dependabot filters unsupported TypeScript versions in the root npm updates", () => {
  const config = readFileSync(new URL(".github/dependabot.yml", root), "utf8");
  const npmUpdate = config
    .split(/^  - package-ecosystem: /m)
    .find((entry) => /^npm\r?$/m.test(entry));
  assert.match(npmUpdate ?? "", /^    directory: \/\r?$/m);
  const ignoreRules = npmUpdate.split(/^    ignore:\r?$/m)[1] ?? "";
  assert.match(
    ignoreRules,
    /^      - dependency-name: typescript\r?\n        versions:\r?\n          - ">=6\.1\.0"\r?$/m,
  );
});

test("the repository ESLint config parses TypeScript", async () => {
  const { ESLint } = await import("eslint");
  const eslint = new ESLint({ cwd: fileURLToPath(root) });
  const [result] = await eslint.lintText("export const ready: boolean = true;", {
    filePath: "apps/activity/src/compiler-smoke.ts",
  });
  assert.deepEqual(result.messages, []);
});

test("the boundary checker can read workspace configs and parse the repository", async () => {
  const { checkBoundaries } = await import("../../scripts/engineering/boundaries.mjs");
  assert.deepEqual(checkBoundaries(fileURLToPath(root)), []);
});
