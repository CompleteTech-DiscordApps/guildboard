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

test("Discord guides distinguish the T8 upgrade fixture from v1 first-message authentication", () => {
  function sectionText(document, heading) {
    const section = document.split(`## ${heading}`)[1]?.split("\n## ")[0];
    assert.ok(section, `${heading} section is present`);
    return section.replace(/\s+/g, " ");
  }
  const contract = sectionText(guide, "Planned OpenAPI and WebSocket contract");
  const transport = sectionText(companion, "T8 transport slice");
  for (const text of [contract, transport]) {
    assert.doesNotMatch(text, /validate origin and session at upgrade/i);
    assert.ok(text.includes("(workstreams/T8.md#websocket-version-and-bounds)"));
    assert.ok(text.includes("(adr/0120-api-and-bot.md)"));
    assert.ok(text.includes("(adr/0100-identity-membership-sessions.md)"));
    assert.match(text, /Origin.*`guildboard\.v1`.*`101` before session authentication/);
    assert.match(
      text,
      /closed `AuthV1` first message.*at most 4 KiB across all fragments.*within 10 seconds of upgrade/,
    );
    assert.match(
      text,
      /scoped board-read authorization before.*room join.*command dispatch.*protected delivery/,
    );
    assert.match(text, /repeat both checks on every reconnect/i);
  }
  assert.match(contract, /socket must stay disabled pending T8 and security agreement on/);
  assert.match(transport, /socket must remain disabled until T8 and security agree on/);
  assert.match(
    transport,
    /Timeout, an invalid first message or authorization failure closes the socket with `1008`/,
  );
  assert.match(transport, /excess size closes it with `1009`/);
  assert.match(
    transport,
    /offline fixture\]\(workstreams\/T8\.md#websocket-version-and-bounds\) authenticates at upgrade/,
  );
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
