import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = new URL("../../", import.meta.url);

test("npm accepts the locked compiler and lint peer dependencies", () => {
  const args = ["ci", "--dry-run", "--ignore-scripts", "--offline", "--no-audit", "--no-fund"];
  const npm = process.env.npm_execpath;
  const result = spawnSync(npm ? process.execPath : "npm", npm ? [npm, ...args] : args, {
    cwd: root,
    encoding: "utf8",
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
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
