import { readFileSync, existsSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const adr = readFileSync("docs/adr/0100-identity-membership-sessions.md", "utf8");
const index = readFileSync("docs/adr/README.md", "utf8");

test("real sign-ins require proven provider binding against stolen codes", () => {
  assert.match(adr, /attacker who obtains a victim's unused code/);
  assert.match(adr, /session with the victim's identity and real permissions/);
  assert.match(adr, /Real authorization transactions stay disabled until P2 and P4 confirm/);
  assert.match(adr, /If verification fails or is unavailable, fail closed/);
  assert.doesNotMatch(adr, /risk is accepted for the experiment|only the PKCE wording changes/);
});

test("SDK sign-in cannot start without verified application and exact redirect binding", () => {
  assert.match(
    adr,
    /Real authorization transactions stay disabled until P2 and P4 confirm.*S256 verifier, the approved application and the exact approved redirect parameters/,
  );
  assert.match(
    adr,
    /\| P4 \|.*SDK.*\|.*approved application and exact approved redirect.*different application.*different redirect.*unchanged.*no session/,
  );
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

test("Discord evidence does not claim an undocumented private-server run", () => {
  assert.doesNotMatch(adr, /### Observed once|private test server|reads returned 200/);
  assert.match(adr, /P5 \| Get Guild Member by a bot works/);
  assert.match(adr, /The evidence reads remain unverified until P5 and P6 pass/);
});

test("source ordering publishes cross-channel invalidations independently of freshness", () => {
  assert.match(adr, /Order each source against its own last accepted observation/);
  assert.match(adr, /oldest input time is used only for the combined evidence freshness deadline/);
  assert.match(
    adr,
    /publish each newer membership or role-set observation even if another input is stale/,
  );
  assert.match(adr, /invalidates affected evidence across channels in the same transaction/);
  assert.match(adr, /channel B sees its removal with role definitions cached at 10:00:10/);
  assert.match(adr, /reject delayed older member answers/);
});

test("ownership has its own version and transfers invalidate both member fences", () => {
  assert.match(adr, /monotonic accepted version for each member read, guild ownership read/);
  assert.match(adr, /ownership transfer.*former and new owners.*across all channels/);
  assert.match(adr, /\| P7 \|.*ownership.*\|.*former owner's cached channel access/);
});

test("a later REST read cannot restore authority fenced by an observed removal", () => {
  assert.match(adr, /Record the removal durably under the same fence/);
  assert.match(adr, /a later or repeated REST response.*cannot restore the removed authority/);
  assert.match(adr, /verified provider evidence.*ordered after the recorded removal/);
  assert.match(adr, /\| P7 \|.*\|.*older value returned by a later request/);
});

test("freshness deadline does not promise a Discord revocation window", () => {
  assert.match(adr, /At the configured freshness deadline, the server tries one refresh/);
  assert.match(
    adr,
    /Discord REST may continue returning old data; until P7 establishes propagation, that delay is unbounded/,
  );
  assert.doesNotMatch(
    adr,
    /up to 60 s plus|up to 60 s late revocation|Revocation is bounded at 60 s/,
  );
});

test("browser sockets stay blocked until a compatible authenticated upgrade is agreed", () => {
  assert.match(adr, /require authenticated, scoped read access before upgrade/);
  assert.match(adr, /missing session gets HTTP 401 and no upgrade/);
  assert.match(adr, /do not enable the browser board socket until T8 and security agree/);
  assert.match(adr, /origin, credential handling, limits, status codes and fixtures/);
  assert.doesNotMatch(adr, /token is sent in the \*\*first message\*\*/);
});
