import assert from "node:assert/strict";
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkTestSupport } from "../../scripts/engineering/check-test-support.mjs";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const supportRoot = path.join(repositoryRoot, "tests/support");

test("the test support declarations and their consumers typecheck without emit", () => {
  const result = checkTestSupport();
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.error, undefined);
});

test("compile-only conformance stays outside node:test runtime discovery", async () => {
  const config = JSON.parse(await readFile(path.join(supportRoot, "tsconfig.json"), "utf8"));
  assert.deepEqual(config.include, ["port-conformance.ts"]);
  assert.equal(config.compilerOptions.noEmit, true);

  const testRunner = await readFile(
    path.join(repositoryRoot, "scripts/engineering/test.mjs"),
    "utf8",
  );
  const matcherSource = /return (\/.*?\/)\.test\(entry\.name\)/.exec(testRunner)?.[1];
  assert.ok(matcherSource);
  const runtimeDiscovery = new RegExp(matcherSource.slice(1, -1));
  assert.equal(runtimeDiscovery.test("port-conformance.ts"), false);
  assert.equal(runtimeDiscovery.test("test-support-types.test.mjs"), true);
});

test("a broken support declaration makes the local driver fail", async (context) => {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "guildboard-test-types-"));
  context.after(() => rm(temporaryRoot, { recursive: true, force: true }));

  const supportCopy = path.join(temporaryRoot, "tests/support");
  const activityCopy = path.join(temporaryRoot, "apps/activity/src");
  await mkdir(supportCopy, { recursive: true });
  await mkdir(activityCopy, { recursive: true });
  for (const name of [
    "clock.d.mts",
    "ids.d.mts",
    "discord.d.mts",
    "index.d.mts",
    "port-conformance.ts",
  ]) {
    await cp(path.join(supportRoot, name), path.join(supportCopy, name));
  }
  await cp(
    path.join(repositoryRoot, "apps/activity/src/reconnect.ts"),
    path.join(activityCopy, "reconnect.ts"),
  );

  const declarationPath = path.join(supportCopy, "clock.d.mts");
  const declaration = await readFile(declarationPath, "utf8");
  await writeFile(
    declarationPath,
    declaration.replace("clearTimeout(handle: unknown)", "clearTimeout(handle: string)"),
  );
  await writeFile(
    path.join(supportCopy, "tsconfig.json"),
    JSON.stringify({
      extends: path.join(repositoryRoot, "tsconfig.base.json"),
      compilerOptions: { noEmit: true, module: "ESNext", moduleResolution: "Bundler" },
      include: ["port-conformance.ts"],
    }),
  );

  const result = checkTestSupport({
    project: path.join(supportCopy, "tsconfig.json"),
    cwd: repositoryRoot,
  });
  assert.notEqual(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(`${result.stdout}\n${result.stderr}`, /not assignable|cannot be assigned/i);
});
