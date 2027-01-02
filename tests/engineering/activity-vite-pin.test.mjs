import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../../", import.meta.url);
const readText = (relativePath) => readFileSync(new URL(relativePath, root), "utf8");
const readJson = (relativePath) => JSON.parse(readText(relativePath));

test("Activity pins Vite 7.3.8 in manifest, lockfile, and docs without lightningcss", () => {
  const pkg = readJson("apps/activity/package.json");
  const lock = readJson("package-lock.json");
  const adr = readText("docs/adr/0400-activity-interface.md");
  const workstream = readText("docs/workstreams/T7.md");

  assert.equal(pkg.devDependencies.vite, "7.3.8");
  assert.equal(lock.packages["apps/activity"].devDependencies.vite, "7.3.8");

  const isVite = (entry) => /(?:^|\/)node_modules\/vite$/.test(entry);
  assert.deepEqual(Object.keys(lock.packages).filter(isVite), ["node_modules/vite"]);
  assert.equal(lock.packages["node_modules/vite"].version, "7.3.8");
  assert.equal(lock.packages["node_modules/vite"].license, "MIT");
  assert.equal(lock.packages["node_modules/vite"].dependencies?.lightningcss, undefined);

  const isLightning = (entry) => /(?:^|\/)node_modules\/lightningcss(?:$|[-/])/.test(entry);
  assert.deepEqual(Object.keys(lock.packages).filter(isLightning), []);

  assert.match(adr, /\*\*Bundler\*\*: `vite` `7\.3\.8` \(`MIT`\)/);
  assert.match(workstream, /`vite` `7\.3\.8` \(`MIT`/);
});

test("Activity manifest matches the architecture-controls baseline and latest decision", () => {
  const manifestPath = "apps/activity/package.json";
  const bytes = readFileSync(new URL(manifestPath, root));
  const digest = createHash("sha256").update(bytes).digest("hex");
  const { boundaries } = readJson("docs/architecture-controls/baseline.json");
  const { records } = readJson("docs/architecture-controls/decisions.json");

  assert.equal(boundaries[manifestPath], digest);
  const latest = records.findLast((record) => record.boundary === manifestPath);
  assert.equal(latest?.new_sha256, digest);
});

test("Dependabot ignores semver-major Vite updates in the root npm updates", () => {
  const config = readText(".github/dependabot.yml");
  const npmUpdate = config
    .split(/^  - package-ecosystem: /m)
    .find((entry) => /^npm\r?$/m.test(entry));
  assert.match(npmUpdate ?? "", /^    directory: \/\r?$/m);
  const ignoreMatch = npmUpdate.match(/^    ignore:\r?\n((?:      .*\r?\n?|\r?\n)*)/m);
  const ignoreRules = ignoreMatch?.[1] ?? "";
  assert.match(
    ignoreRules,
    /^      - dependency-name: (?:"vite"|vite)\r?\n        update-types:\r?\n          - "version-update:semver-major"\r?$/m,
  );
});
