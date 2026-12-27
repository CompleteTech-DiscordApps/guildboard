import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

test("unreleased notes retain the configuration, bot intake and edge changes", () => {
  const notes = readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8");
  const unreleased = notes.split(/^## /m)[1];
  assert.match(unreleased, /Validate service-specific Discord configuration/);
  assert.match(unreleased, /signed Discord interaction intake/);
  assert.match(unreleased, /Nginx empty-edge syntax and route experiment/);
  assert.doesNotMatch(unreleased, /^(<{7}|={7}|>{7})/m);
});
