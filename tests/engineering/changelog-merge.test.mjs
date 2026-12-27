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

test("unreleased notes retain the Fastify API foundation alongside main changes without conflicts", () => {
  const changelog = readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8");
  assert.doesNotMatch(changelog, /^(<{7}|={7}|>{7})/m);
  const unreleased = changelog.split(/^## /m)[1];
  assert.match(
    unreleased,
    /^- Record the remaining channel-default authorization and integration handoff\.$/m,
  );
  assert.match(unreleased, /^- Add a disconnected Activity shell and static production build\.$/m);
  assert.match(unreleased, /^- Add a pure ADR 0110 authorization decision and local tests\.$/m);
  assert.match(
    unreleased,
    /^- Add a non-listening Fastify API foundation.*bounded JSON validation\.$/m,
  );
  assert.match(
    unreleased,
    /^- Validate service-specific Discord configuration with names-only diagnostics\.$/m,
  );
  assert.match(
    unreleased,
    /^- Update the GoDaddy guide to map offline infrastructure files and deployment gaps\.$/m,
  );
});
