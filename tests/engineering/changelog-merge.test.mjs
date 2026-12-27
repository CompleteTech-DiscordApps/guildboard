import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("unreleased notes retain the Activity, guide and signed interaction changes", () => {
  const unreleased = readFileSync("CHANGELOG.md", "utf8").split(/^## /m)[1];
  assert.match(unreleased, /disconnected Activity shell.*static production build/);
  assert.match(unreleased, /GoDaddy guide.*offline infrastructure/);
  assert.match(unreleased, /signed Discord interaction intake.*PING/);
});
