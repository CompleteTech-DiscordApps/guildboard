import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const checker = path.resolve("scripts/verification/check-support-imports.mjs");
const temporary = mkdtempSync(path.join(os.tmpdir(), "gb support imports "));

function module(name, source) {
  const file = path.join(temporary, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, source);
  return path.relative(temporary, file);
}

function check(...modules) {
  return spawnSync(process.execPath, [checker, "--root", temporary, ...modules], {
    encoding: "utf8",
    timeout: 15_000,
    maxBuffer: 64 * 1024,
  });
}

test("fresh child imports allow exports and paths containing spaces", () => {
  const harmless = module("plain.mjs", "export const answer = 42;\n");
  const spaced = module("folder with spaces/harmless module.mjs", "export default 'ok';\n");
  const result = check(harmless, spaced);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Checked 2 support modules/);
});

test("detects descriptor, environment, cwd and listener changes without values", () => {
  const global = module(
    "global.mjs",
    "Object.defineProperty(globalThis, 'gbImportProbe', { value: true });\n",
  );
  const environment = module("environment.mjs", "process.env.GB_IMPORT_PROBE = 'private-value';\n");
  const cwd = module("cwd.mjs", "process.chdir('elsewhere');\n");
  const listeners = module("listener.mjs", "process.on('uncaughtExceptionMonitor', () => {});\n");
  mkdirSync(path.join(temporary, "elsewhere"));
  const result = check(global, environment, cwd, listeners);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /global\.mjs: global/);
  assert.match(result.stderr, /environment\.mjs: environment/);
  assert.match(result.stderr, /cwd\.mjs: cwd/);
  assert.match(result.stderr, /listener\.mjs: listeners/);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /private-value/);
});

test("reports a thrown import and bounds a referenced timer by natural exit", () => {
  const thrown = module("throws.mjs", "throw new Error('private error text');\n");
  const timer = module("timer.mjs", "setInterval(() => {}, 60_000);\n");
  const result = check(thrown, timer);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /throws\.mjs: import/);
  assert.match(result.stderr, /timer\.mjs: timeout/);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /private error text/);
});

test.after(() => rmSync(temporary, { recursive: true, force: true }));
