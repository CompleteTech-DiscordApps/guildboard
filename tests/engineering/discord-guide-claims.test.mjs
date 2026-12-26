import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const guide = readFileSync(
  new URL("../../docs/discord-developer-guide.md", import.meta.url),
  "utf8",
);
const companion = readFileSync(
  new URL("../../docs/discord-transport-candidates.md", import.meta.url),
  "utf8",
);

test("changed Discord claims have current status, specific handoffs and companion links", () => {
  const current = guide.split("### Current status of changed claims")[1]?.split("\n## ")[0];
  assert.ok(current, "current claim status section is present");
  for (const [claim, section, terms] of [
    ["discord-registration-mappings", "t1-exchange-and-refresh", /redirect.*(?:binding|exchange)/i],
    ["discord-http-wss-contract", "t8-transport-slice", /(?:routes|schemas).*subprotocol/i],
  ]) {
    const row = current.split("\n").find((line) => line.includes(`(#${claim})`));
    assert.ok(row, `current row for ${claim}`);
    assert.match(row, /\| unresolved \|/);
    assert.match(row, /#428/);
    assert.match(row, /owners/i);
    assert.match(row, /client and security consumers/i);
    assert.match(row, terms);
    assert.ok(row.includes(`discord-transport-candidates.md#${section}`));
    assert.ok(companion.toLowerCase().includes(`## ${section.replaceAll("-", " ")}`));
  }
});

test("T1 guide distinguishes evidence refresh from session renewal", () => {
  const section = companion.split("## T1 exchange and refresh")[1]?.split("\n## ")[0];
  assert.ok(section);
  const text = section.replace(/\s+/g, " ");
  assert.match(
    text,
    /Evidence refresh preserves the session ID, handle, generation and original hard expiry/,
  );
  assert.match(
    text,
    /Renewal beyond hard expiry requires a fresh authorization transaction and a new session/,
  );
});
