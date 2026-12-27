import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const guide = read("docs/godaddy-operations-guide.md");

test("operator links to the GoDaddy guide resolve to headings or explicit anchors", () => {
  const anchors = new Set(
    [...guide.matchAll(/^#{1,6} (.+)$/gm)].map((match) =>
      match[1]
        .toLowerCase()
        .replace(/[^\p{L}\p{N}_ -]/gu, "")
        .replaceAll(" ", "-"),
    ),
  );
  for (const match of guide.matchAll(/<a id="([^"]+)"/g)) anchors.add(match[1]);
  for (const path of ["docs/runbooks/README.md", "docs/verification/t11-backup-inventory.md"]) {
    const links = [...read(path).matchAll(/godaddy-operations-guide\.md#([\w-]+)/g)];
    assert.ok(links.length, `${path} has guide links`);
    for (const [, fragment] of links) assert.ok(anchors.has(fragment), `${path}: #${fragment}`);
  }
});

test("VPS SQL procedure requires the ADR's socket-only configuration and listener check", () => {
  const section = guide.split("## Private SQL, assets and secrets")[1]?.split("\n## ")[0];
  assert.ok(section);
  const text = section.replace(/\s+/g, " ");
  assert.match(text, /private Unix socket/i);
  assert.match(text, /skip-networking/);
  assert.match(text, /mysqlx=OFF/);
  assert.match(text, /no (?:MySQL )?TCP listener on any interface/i);
  assert.doesNotMatch(text, /loopback or a restricted private database interface/i);
});
