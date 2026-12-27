import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("unreleased notes retain the guide and signed interaction intake changes", () => {
  const unreleased = readFileSync("CHANGELOG.md", "utf8").split(/^## /m)[1];
  assert.match(unreleased, /GoDaddy guide.*offline infrastructure/);
  assert.match(unreleased, /signed Discord interaction intake.*PING/);
});

test("unreleased notes retain the Fastify API foundation alongside main changes without conflicts", () => {
  const changelog = readFileSync("CHANGELOG.md", "utf8");
  assert.doesNotMatch(changelog, /^(<{7}|={7}|>{7})/m);
  const unreleased = changelog.split(/^## /m)[1];
  assert.match(
    unreleased,
    /^- Add a non-listening Fastify API foundation.*bounded JSON validation\.$/m,
  );
  assert.match(
    unreleased,
    /^- Update the GoDaddy guide to map offline infrastructure files and deployment gaps\.$/m,
  );
});
