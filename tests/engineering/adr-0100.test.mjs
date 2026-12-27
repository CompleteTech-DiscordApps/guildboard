import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const adr = readFileSync("docs/adr/0100-identity-membership-sessions.md", "utf8");
const index = readFileSync("docs/adr/README.md", "utf8");
const identity = readFileSync("docs/workstreams/T1.md", "utf8");
const transport = readFileSync("docs/workstreams/T8.md", "utf8");
const indexRows = [
  ...index.matchAll(/^\| `(\d{4})` \| \[([^\]]+)\]\(([^)]+)\) \| ([^|]+) \| ([^|]+) \|$/gm),
];

test("real sign-ins require proven provider binding against stolen codes", () => {
  assert.match(adr, /attacker who obtains a victim's unused code/);
  assert.match(adr, /session with the victim's identity and real permissions/);
  assert.match(adr, /Real authorization transactions stay disabled until .*P2 and P4 confirm/);
  assert.match(adr, /If verification fails or is unavailable, fail closed/);
  assert.doesNotMatch(adr, /risk is accepted for the experiment|only the PKCE wording changes/);
});

test("SDK sign-in cannot start without verified application and exact redirect binding", () => {
  assert.match(
    adr,
    /Real authorization transactions stay disabled until .*P2 and P4 confirm.*S256 verifier, the approved application and the exact approved redirect parameters/,
  );
  assert.match(
    adr,
    /\| P4 \|.*SDK.*\|.*approved application and exact approved redirect.*different application.*different redirect.*unchanged.*no session/,
  );
});

test("P4 isolates exact redirect binding from redirect registration and local validation", () => {
  const controls = adr.split("**P4 redirect controls.** ")[1]?.split("\n\n")[0];
  assert.ok(controls);
  assert.match(controls, /independently valid alternate redirect to the same test application/);
  assert.match(
    controls,
    /successful Discord token exchanges through the actual SDK flow.*each redirect/,
  );
  assert.match(controls, /fresh SDK-issued codes and swap only the redirect at exchange/);
  assert.match(
    controls,
    /keeping the application, its valid credentials and each code's matching verifier/,
  );
  assert.match(controls, /Record Discord's exchange status and error classification/);
  assert.match(
    controls,
    /If the SDK flow cannot establish both positive controls.*gate stays closed/,
  );
});

test("P4 confirms application binding using a redirect that works for both apps", () => {
  const controls = adr.split("**P4 application controls.** ")[1]?.split("\n\n")[0];
  assert.ok(controls);
  assert.match(controls, /same approved redirect to both controlled applications/);
  assert.match(
    controls,
    /successful Discord token exchanges.*each application.*own SDK-issued code/,
  );
  assert.match(
    controls,
    /fresh SDK-issued codes.*swap only the application and its valid credentials/,
  );
  assert.match(controls, /same redirect and each code's matching verifier/);
  assert.match(controls, /Record Discord's exchange status and error classification/);
  assert.match(controls, /either positive control fails.*inconclusive.*gate stays closed/);
});

test("SDK exchange requires proof of exactly identify before using the token", () => {
  assert.match(
    adr,
    /^4\. .*Before using the token, verify from authoritative Discord evidence.*exactly `identify`/m,
  );
  assert.match(
    adr,
    /^4\. .*If the grant is missing, malformed, ambiguous or includes another scope.*discard/m,
  );
  assert.match(adr, /^5\. Only after the granted scope is verified.*current-user route/m);
  assert.match(adr, /Real authorization transactions stay disabled until P1 verifies/);
  assert.match(adr, /\| P1 \|.*successful `identify`.*extra scope.*missing.*malformed/);
});

test("pre-claim binding failure leaves the correctly bound exchange one claim", () => {
  assert.match(
    adr,
    /^3\. .*Before claiming.*syntax.*expiry.*scope.*application.*origin.*redirect.*guild.*channel.*atomic/m,
  );
  assert.match(
    adr,
    /\| Pre-claim binding mismatch.*\| `UNAUTHENTICATED` \|.*open transaction is unchanged/,
  );
  assert.match(adr, /\| Discord refuses the code.*\|.*\| The claimed transaction is retired/);
  assert.match(adr, /\| Ambiguous exchange outcome.*\|.*\| The claimed transaction is retired/);
  assert.match(adr, /correctly bound request can still claim the same transaction once/);
});

test("unsupported channel types, including threads, fail closed for both callers", () => {
  assert.match(adr, /Only guild text .*guild voice .*guild announcement/);
  assert.match(adr, /Deny every other type, including public, private and announcement threads/);
  assert.match(adr, /both session selectors and interaction invocation channels/);
  assert.match(adr, /thread under a hidden parent and a private thread the user cannot view/);
});

test("identity defers policy and delegates transport to ADR 0120 and T10", () => {
  assert.doesNotMatch(adr, /\]\(011[02]-[^)]+\)/);
  assert.match(adr, /member generation used by policy fences/);
  assert.match(adr, /Strict evidence.*required for control actions/);
  assert.match(adr, /board visibility rules remain pending/);
  assert.match(adr, /ADR 0120 for routes and Origin checks and T10 for trusted proxy handling/);
  assert.match(adr, /`Authorization` with the bearer scheme/);
});

test("ADR index rows form one uninterrupted Markdown table body", () => {
  assert.ok(index.includes(indexRows.map(([row]) => row).join("\n")));
});

test("ADR index lists every numbered decision once and in numeric order", () => {
  const files = readdirSync("docs/adr")
    .filter((file) => /^\d{4}-.+\.md$/.test(file))
    .sort();
  assert.deepEqual(
    indexRows.map(([, number, , file]) => [number, file]),
    files.map((file) => [file.slice(0, 4), file]),
  );
});

test("ADR index records the identity decision's proposed status and issue", () => {
  const row = indexRows.find((entry) => entry[1] === "0100");
  assert.ok(row);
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
  assert.match(adr, /Check conflicts before discarding delayed older member answers/);
});

test("conflicts in overlapping source reads fence disputed authority before commit and release", () => {
  assert.match(adr, /compared with every overlapping observation of the same source/);
  assert.match(
    adr,
    /Overlapping or tied reads that disagree about authority have unknown provider order/,
  );
  assert.match(
    adr,
    /Publish the conflict.*under the member fence before any further affected commit or release/,
  );
  assert.match(
    adr,
    /membership, member state, role assignments, ownership, role definitions and channel overwrites/,
  );
  assert.match(
    adr,
    /Deny any authority that depends on the disputed values across all affected channels/,
  );
  assert.match(adr, /\| P7 \|.*both completion orders across channels/);
});

test("ownership has its own version and transfers invalidate both member fences", () => {
  assert.match(adr, /monotonic accepted version for each member read, guild ownership read/);
  assert.match(adr, /ownership transfer.*former and new owners.*across all channels/);
  assert.match(adr, /\| P7 \|.*ownership.*\|.*former owner's cached channel access/);
});

test("ownership conflicts require provider ordering regardless of local removal history", () => {
  assert.match(
    adr,
    /Any reply naming a different owner conflicts with the last accepted owner.*absent from local history/,
  );
  assert.match(adr, /Retain the last accepted owner and existing removal records/);
  assert.match(
    adr,
    /Only verified provider ordering can resolve the conflict.*confirm the accepted owner.*establish a transfer/,
  );
  assert.match(adr, /A recorded removal describes an earlier tenure/);
  assert.match(
    adr,
    /Independently sufficient role-based access remains usable on current evidence/,
  );
  assert.match(
    adr,
    /\| P7 \|.*transfer back to a recorded former owner.*later reply naming the accepted owner/,
  );
});

test("older agreeing replies preserve current authority evidence and freshness", () => {
  assert.match(
    adr,
    /Keep the accepted observation separate from overlap history.*An older or tied agreeing reply leaves its version and freshness deadline unchanged/,
  );
});

test("a first grant after observed absence needs provider ordering across channels", () => {
  assert.match(adr, /observed absence.*even if no prior grant.*non-overlapping/);
  assert.match(adr, /provider evidence orders the grant after.*absence.*all affected channels/);
  assert.match(adr, /\| P7 \|.*first read.*absent.*verified later grant/);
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

test("browser sockets require review and scoped authentication before access", () => {
  assert.match(adr, /do not enable the browser board socket until T8 and security agree/);
  assert.match(adr, /origin, credential handling, limits, status codes and fixtures/);
  assert.doesNotMatch(adr, /missing session gets HTTP 401 and no upgrade/);
  assert.match(adr, /Tokens never go in URLs/);
  assert.match(adr, /1008.*1009/);
});

test("the merged identity and API decisions share one browser socket bootstrap", () => {
  const api = readFileSync("docs/adr/0120-api-and-bot.md", "utf8");
  assert.match(adr, /0120-api-and-bot\.md/);
  assert.match(api, /0100-identity-membership-sessions\.md/);
  for (const decision of [adr, api]) {
    assert.match(decision, /Origin.*upgrade/);
    assert.match(decision, /10 seconds.*`AuthV1` first message.*4 KiB.*fragments/);
    assert.match(decision, /no room, command dispatch or protected data/);
    assert.match(
      decision,
      /On every reconnect, repeat the same authentication and scoped read checks/,
    );
  }
  assert.match(identity, /ADR 0120/);
  assert.match(transport, /For runtime WebSocket authentication, follow ADR 0120/);
});

test("both adapters require compatible Discord evidence with the bot installed", () => {
  const api = readFileSync("docs/adr/0120-api-and-bot.md", "utf8");
  assert.match(api, /Both adapters must fail closed.*common permission state/);
  assert.match(api, /resolver shared with `apps\/bot` using the `bot` install scope/);
  assert.doesNotMatch(api, /whether that resolver requires|if needed by ADR 0100/);
});

test("identity and transport preserve the socket binding during evidence refresh", () => {
  assert.match(
    adr,
    /evidence refresh preserves the session ID, handle, generation and hard expiry/,
  );
  assert.match(identity, /preserves the session ID, handle, generation and original\s+hard expiry/);
  assert.match(transport, /evidence\s+refresh preserves both bound session values/);
  assert.match(transport, /Use the current membership evidence and policy versions/);
  assert.match(
    adr,
    /\| P9 \|.*protected command and release.*cross a routine evidence refresh.*same socket.*hard expiry/,
  );
});

test("separate Discord reads must prove a common permission state", () => {
  const rule = adr.split("**Compatible sources.** ")[1]?.split("\n")[0];
  assert.ok(rule);
  assert.match(rule, /same provider snapshot.*verified provider guarantee.*held simultaneously/);
  assert.match(rule, /No such proof.*Discord REST.*disabled.*DEPENDENCY_UNAVAILABLE/);
  assert.match(
    adr,
    /\| P6 \|.*read the member.*remove the role.*grant.*overwrite.*deny.*session.*interaction.*commit and release/,
  );
});
