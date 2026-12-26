import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url)));
const lock = JSON.parse(readFileSync(new URL("../../package-lock.json", import.meta.url)));

test("root pinned dev dependencies match the lockfile and resolved packages", () => {
  assert.deepEqual(lock.packages[""].devDependencies, manifest.devDependencies);
  for (const [name, version] of Object.entries(manifest.devDependencies)) {
    assert.equal(lock.packages[`node_modules/${name}`].version, version, name);
  }
});

test("configuration tooling documentation tracks the pin and dates historical license evidence", () => {
  const docs = readFileSync(new URL("../../docs/tooling-dependencies.md", import.meta.url), "utf8");
  const evidence = JSON.parse(
    readFileSync(new URL("../../docs/evidence/config-tooling-2026-10-24.json", import.meta.url)),
  );
  const historicalNode = evidence.packages.find((item) => item.name === "@types/node");
  assert.ok(docs.includes(`| @types/node | ${manifest.devDependencies["@types/node"]} |`));
  assert.ok(docs.includes(`historical evidence for @types/node ${historicalNode.version}`));
});
