import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const checker = path.resolve("scripts/engineering/test-name-check.mjs");
const suite = 'import { test } from "node:test"; test("fixture", () => {});';
const helper = 'import { mock } from "node:test"; mock.timers.enable(); /test\(/.test("test(");';

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "guildboard-test-names-"));
  const files = {
    conventional: "packages/demo/test/accepted.test.mjs",
    localRegistration: "packages/demo/test/local.test.mjs",
    spec: "packages/demo/test/legacy.spec.ts",
    hyphenated: "apps/demo/test/legacy-test-v2.cjs",
    wrongHyphen: "packages/demo/test/legacy-v2.mjs",
    nested: "tests/engineering/nested/space name.test.js",
    helper: "tests/support/test-helper.mjs",
    ignored: "packages/demo/test/dist/compiled.test.js",
    coverage: "packages/demo/test/coverage/generated.test.js",
    build: "packages/demo/test/engineering-build/generated.test.js",
    dependencies: "packages/demo/test/node_modules/dependency.test.js",
    hidden: "packages/demo/test/.cache/hidden.test.js",
    outside: "packages/demo/src/not-a-test.test.js",
    workspace: "packages/demo/test/non-test.ts",
  };
  for (const relative of Object.values(files)) {
    const target = path.join(root, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    const content = relative === files.helper || relative === files.workspace
      ? helper
      : relative === files.localRegistration
        ? 'const test = (_name, fn) => fn(); test("fixture", () => {});'
        : suite;
    writeFileSync(target, content);
  }
  return { root, files };
}

function run(root, args = []) {
  return spawnSync(process.execPath, [checker, ...args], {
    cwd: root,
    encoding: "utf8",
  });
}

test("audits test-folder candidates against root discovery and recognizes node:test helpers", () => {
  const { root, files } = fixture();
  try {
    const result = run(root);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 1, output);
    assert.match(output, /accepted\.test\.mjs/);
    assert.match(output, /local\.test\.mjs/);
    assert.match(output, /legacy\.spec\.ts/);
    assert.match(output, /legacy-test-v2\.cjs/);
    assert.match(output, /legacy-v2\.mjs: UNMATCHED likely test/);
    assert.match(output, /space name\.test\.js/);
    assert.match(output, /test-helper\.mjs/);
    assert.match(output, /helper/i);
    assert.doesNotMatch(output, /not-a-test\.test\.js/);
    assert.doesNotMatch(output, /dist[\\/]compiled\.test\.js/);
    assert.doesNotMatch(output, /coverage[\\/]generated\.test\.js/);
    assert.doesNotMatch(output, /engineering-build[\\/]generated\.test\.js/);
    assert.doesNotMatch(output, /node_modules[\\/]dependency\.test\.js/);
    assert.doesNotMatch(output, /\.cache[\\/]hidden\.test\.js/);
    assert.match(output, /\.spec/);
    assert.match(output, /test-.*\.(?:[cm]?js|ts)/);
    assert.ok(files.workspace);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a positional file path narrows the audit to that candidate", () => {
  const { root, files } = fixture();
  try {
    const selected = run(root, [files.spec]);
    const selectedOutput = selected.stdout + selected.stderr;
    assert.equal(selected.status, 1, selectedOutput);
    assert.match(selectedOutput, /legacy\.spec\.ts/);
    assert.doesNotMatch(selectedOutput, /accepted\.test\.mjs/);
    const spaced = run(root, [files.nested]);
    assert.equal(spaced.status, 0, spaced.stdout + spaced.stderr);
    assert.match(spaced.stdout, /space name\.test\.js/);
    const missing = run(root, ["packages/demo/test/missing.test.js"]);
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /expected an existing JavaScript or TypeScript source file/);

  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
