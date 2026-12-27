import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("unreleased notes retain the Activity, auth, configuration, guide, bot intake and edge changes", () => {
  const notes = readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8");
  const unreleased = notes.split(/^## /m)[1];
  assert.match(unreleased, /disconnected Activity shell.*static production build/);
  assert.match(unreleased, /pure ADR 0110 authorization decision/);
  assert.match(unreleased, /Validate service-specific Discord configuration/);
  assert.match(unreleased, /GoDaddy guide.*offline infrastructure/);
  assert.match(unreleased, /signed Discord interaction intake.*PING/);
  assert.match(unreleased, /Nginx empty-edge syntax and route experiment/);
  assert.doesNotMatch(notes, /^(<{7}|={7}|>{7})/m);
});
