import { readFileSync, existsSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const adr = readFileSync("docs/adr/0100-identity-membership-sessions.md", "utf8");
const index = readFileSync("docs/adr/README.md", "utf8");

test("real sign-ins require proven provider binding against stolen codes", () => {
  assert.match(adr, /attacker who obtains a victim's unused code/);
  assert.match(adr, /session with the victim's identity and real permissions/);
  assert.match(adr, /Real sign-ins remain disabled until P2 and P4 confirm/);
  assert.match(adr, /If verification fails or is unavailable, fail closed/);
  assert.doesNotMatch(adr, /risk is accepted for the experiment|only the PKCE wording changes/);
});

test("unsupported channel types, including threads, fail closed for both callers", () => {
  assert.match(adr, /Only guild text .*guild voice .*guild announcement/);
  assert.match(adr, /Deny every other type, including public, private and announcement threads/);
  assert.match(adr, /both session selectors and interaction invocation channels/);
  assert.match(adr, /thread under a hidden parent and a private thread the user cannot view/);
});

test("identity decision stands alone and defers missing policy and transport decisions", () => {
  assert.doesNotMatch(adr, /\]\(011[02]-[^)]+\)/);
  assert.match(adr, /member generation used by policy fences/);
  assert.match(adr, /Strict evidence.*required for control actions/);
  assert.match(adr, /board visibility rules remain pending/);
  assert.match(adr, /route paths, proxy handling and detailed origin rules remain pending/);
  assert.match(adr, /`Authorization` with the bearer scheme/);
});

test("ADR index includes the proposed identity decision in numeric order", () => {
  const rows = [
    ...index.matchAll(/^\| `(\d{4})` \| \[([^\]]+)\]\(([^)]+)\) \| ([^|]+) \| ([^|]+) \|$/gm),
  ];
  const ids = rows.map((row) => row[1]);
  assert.deepEqual(ids, [...ids].sort());
  const row = rows.find((entry) => entry[1] === "0100");
  assert.ok(row);
  assert.ok(existsSync(`docs/adr/${row[3]}`));
  assert.match(row[4], /Proposed.*accepted.*once merged/i);
  assert.match(row[5], /#35/);
});
