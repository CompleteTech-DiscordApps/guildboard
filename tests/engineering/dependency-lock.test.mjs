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
