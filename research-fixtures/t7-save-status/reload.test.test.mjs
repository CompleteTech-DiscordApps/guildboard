import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const suite = await readFile(new URL("./reload.test.mjs", import.meta.url), "utf8");

test("reload coverage uses distinct shell instances for each persistence boundary", () => {
  assert.match(suite, /const oldShell = startShell\(\)/);
  assert.match(suite, /const reloadedShell = startShell\(\)/);
  assert.match(suite, /oldShell\.receiveReceipt\(delayedReceipt\)/);
  assert.match(suite, /uninterrupted accepted save remains visible/);
});

test("reload coverage names its synthetic limits and never edits the shell fixture", () => {
  assert.match(suite, /do not model browser storage,\s*\/\/ browser lifecycle, an actual transport race, or persistence across real reloads/);
  assert.match(suite, /readFile\(fixtureUrl, "utf8"\)/);
  assert.doesNotMatch(suite, /writeFile|appendFile|truncate/);
});
