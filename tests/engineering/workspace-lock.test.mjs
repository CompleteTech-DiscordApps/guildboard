import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkWorkspaceLock } from "../../scripts/engineering/workspace-lock.mjs";

function writeJson(path, value) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "guildboard-workspace-lock-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const packages = {
    "apps/activity": { name: "@fixture/activity", version: "1.2.3", dependencies: { "@fixture/shared": "^2.0.0" } },
    "packages/shared": { name: "@fixture/shared", version: "2.1.0", devDependencies: { tool: "^4.0.0" } },
  };
  writeJson(join(root, "package.json"), { name: "fixture", workspaces: ["apps/*", "packages/*"] });
  const lockPackages = { "": { name: "fixture", workspaces: ["apps/*", "packages/*"] } };
  for (const [path, manifest] of Object.entries(packages)) {
    writeJson(join(root, path, "package.json"), manifest);
    lockPackages[path] = structuredClone(manifest);
    lockPackages[`node_modules/${manifest.name}`] = { resolved: path, link: true };
  }
  writeJson(join(root, "package-lock.json"), { lockfileVersion: 3, packages: lockPackages });
  return { root, lockPackages, packages };
}

test("current checkout workspaces match their package-lock entries", () => {
  assert.deepEqual(checkWorkspaceLock(new URL("../../", import.meta.url).pathname), []);
});

test("renamed workspace reports name drift and missing current link in sorted order", (t) => {
  const { root, lockPackages } = fixture(t);
  const path = join(root, "packages/shared/package.json");
  writeJson(path, { name: "@fixture/renamed", version: "2.1.0", devDependencies: { tool: "^4.0.0" } });
  writeJson(join(root, "package-lock.json"), { lockfileVersion: 3, packages: lockPackages });
  const diagnostics = checkWorkspaceLock(root);
  assert.ok(diagnostics.includes("packages/shared.name: package-lock value does not match package.json"));
  assert.ok(diagnostics.includes("node_modules/@fixture/renamed: missing workspace link for packages/shared"));
  assert.deepEqual(diagnostics, [...diagnostics].sort((a, b) => a.localeCompare(b)));
});

test("broken workspace link target is rejected", (t) => {
  const { root, lockPackages } = fixture(t);
  lockPackages["node_modules/@fixture/shared"].resolved = "packages/missing";
  writeJson(join(root, "package-lock.json"), { lockfileVersion: 3, packages: lockPackages });
  assert.ok(checkWorkspaceLock(root).some((message) => message.includes("node_modules/@fixture/shared.resolved")));
});

test("stale declared dependency range in lock workspace entry is rejected", (t) => {
  const { root, lockPackages } = fixture(t);
  lockPackages["apps/activity"].dependencies["@fixture/shared"] = "^1.0.0";
  writeJson(join(root, "package-lock.json"), { lockfileVersion: 3, packages: lockPackages });
  assert.ok(checkWorkspaceLock(root).includes("apps/activity.dependencies: package-lock value does not match package.json"));
});

test("removed package with a lingering lock link is rejected", (t) => {
  const { root, lockPackages } = fixture(t);
  rmSync(join(root, "packages/shared"), { recursive: true, force: true });
  writeJson(join(root, "package-lock.json"), { lockfileVersion: 3, packages: lockPackages });
  assert.ok(checkWorkspaceLock(root).includes("node_modules/@fixture/shared: stale workspace link to packages/shared"));
});

test("ordinary nested third-party package versions are allowed", (t) => {
  const { root, lockPackages } = fixture(t);
  lockPackages["node_modules/tool"] = { version: "4.2.0" };
  lockPackages["node_modules/tool/node_modules/nested"] = { version: "1.0.0" };
  writeJson(join(root, "package-lock.json"), { lockfileVersion: 3, packages: lockPackages });
  assert.deepEqual(checkWorkspaceLock(root), []);
});
