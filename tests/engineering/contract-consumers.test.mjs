import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { verifyContractConsumers } from "../../scripts/verification/check-contract-consumers.mjs";

const subpaths = [".", "./modes", "./element"];

function fixture() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "gb-contract-consumers-test-"));
  const packageDir = path.join(temp, "package");
  const dist = path.join(packageDir, "dist");
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(
    path.join(packageDir, "package.json"),
    JSON.stringify({
      name: "@guildboard/contracts",
      type: "module",
      exports: Object.fromEntries(
        subpaths.map((subpath) => [
          subpath,
          {
            types: `./dist/${subpath === "." ? "index" : subpath.slice(2)}.d.ts`,
            import: `./dist/${subpath === "." ? "index" : subpath.slice(2)}.js`,
          },
        ]),
      ),
    }),
  );
  for (const name of ["index", "modes", "element"]) {
    fs.writeFileSync(path.join(dist, `${name}.d.ts`), "export {};");
    fs.writeFileSync(path.join(dist, `${name}.js`), "export {};");
  }
  return { temp, packageDir, dist };
}

test("missing public declarations fail and consumer copies are removed", async () => {
  const state = fixture();
  fs.rmSync(path.join(state.dist, "modes.d.ts"));
  try {
    await assert.rejects(
      verifyContractConsumers({ sourcePackage: state.packageDir, tempBase: state.temp }),
      /\.\/modes export target is missing/,
    );
    assert.deepEqual(fs.readdirSync(state.temp), ["package"]);
  } finally {
    fs.rmSync(state.temp, { recursive: true, force: true });
  }
});

test("stale export targets fail before resolving a consumer", async () => {
  const state = fixture();
  const packageJsonPath = path.join(state.packageDir, "package.json");
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
  packageJson.exports["./element"].import = "./dist/removed.js";
  fs.writeFileSync(packageJsonPath, JSON.stringify(packageJson));
  try {
    await assert.rejects(
      verifyContractConsumers({ sourcePackage: state.packageDir, tempBase: state.temp }),
      /\.\/element export target is missing/,
    );
    assert.deepEqual(fs.readdirSync(state.temp), ["package"]);
  } finally {
    fs.rmSync(state.temp, { recursive: true, force: true });
  }
});

test("runtime export mismatches fail and consumer copies are removed", async () => {
  const state = fixture();
  fs.writeFileSync(path.join(state.dist, "index.js"), "export const wrongName = true;");
  try {
    await assert.rejects(
      verifyContractConsumers({ sourcePackage: state.packageDir, tempBase: state.temp }),
      /consumer ESM runtime probe failed/,
    );
    assert.deepEqual(fs.readdirSync(state.temp), ["package"]);
  } finally {
    fs.rmSync(state.temp, { recursive: true, force: true });
  }
});
