# What a signed PING proves about the bot

A passing PING and a refused `/lock` are the expected pair. The current
[bot workspace](../../apps/bot/README.md#interaction-intake) can verify a
synthetic request and return PONG. It has no listener and admits no commands.

Use this exercise when checking [scopes and bot installation](../discord-developer-guide.md#discord-scopes-installation)
for **GB-T13.01.02.T1 (#427)**. The tests provide **synthetic** evidence
(`fake` / `fixture` in [ADR 0401 §6](../adr/0401-test-harness.md)).
Real installation and delivery remain unresolved under
**GB-T13.01.02.V1 (#428)**. The [historical claim register](../evidence/GB-T13-01-02-T1-guide-claims.json)
stays at its recorded guide revision.

## Run the offline checks

Start in the repository root with Git, a POSIX shell, `sed`, Node.js 24
and Python 3.11+ with its standard library. This route was exercised with
Node 24.24.0 and Python 3.12.3. Use a local Node 24 executable on PATH or
set `NODE24` to that executable before starting. Record the revision and
versions. Stop if the Node version does not start with `v24.`.

```sh
git rev-parse HEAD
NODE24=${NODE24:-node}
"$NODE24" --version
python3 -I --version
```

Run the [unchanged intake tests](../../apps/bot/test/intake.test.mjs).
The process below resolves just the package name `@guildboard/bot` to
[its TypeScript source](../../apps/bot/src/index.ts). Node strips types
in memory. This avoids stale build output and needs no installed workspace
packages, downloads, credentials or platform calls.

```sh
"$NODE24" --input-type=module <<'JS'
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

const source = pathToFileURL("apps/bot/src/index.ts").href;
registerHooks({
  resolve(name, context, next) {
    return next(name === "@guildboard/bot" ? source : name, context);
  }
});
await import("./apps/bot/test/intake.test.mjs");
JS
```

Expect **six passes**, zero failures and zero skips. The runner prints test
names. The statuses below come from the assertions inside those tests.
This run leaves type checking and the compiled package export untested.

On a checkout with the [pinned dependencies](../../package.json) already
installed, the [workspace test](../../apps/bot/package.json) is
`npm run test --workspace @guildboard/bot` with Node 24 and npm. It builds
with TypeScript and runs the tests against the package export.

Run the [presentation fixture][reply], inspect the registration example,
then run the [claim table tests](../../tests/verification/test_developer_bot_intake_evidence.py).

```sh
python3 -I -B research-fixtures/t8-command-presentation/test_concealed_replies.py -v
sed -n '/^## Synthetic retained evidence set/,/^## Evidence boundaries and open work/p' docs/research/guildboard-command-registration-lifecycle.md
python3 -I -B -m unittest discover -s tests/verification -p test_developer_bot_intake_evidence.py -v
```

Both Python runs should report six tests and `OK`. The middle command
prints text, including the hypothetical inventories and blocked verdicts.
It performs no registration. If a source is missing, the inventory is empty,
a test fails or execution stops early, record the affected case and error.
Keep the result unresolved until a complete rerun at the recorded revision.
Never supply a real key or change Portal settings to get a passing example.

## Trace the intake results

1. **Verify the bytes.** The [PING fixture][ping] generates a local Ed25519
   key pair, sets a fixed clock and signs the timestamp followed by the raw
   body. Intake verifies before decoding. A matching v1 PING with an extra
   field returns status 200 and a type 1 body. [Changing the signed bytes][request]
   gives 401. The same test checks the edges of the clock window. Intake
   accepts a PING 300 seconds old or 30 seconds ahead and returns 401 at
   301 seconds old or 31 seconds ahead. A GET gives 405. A body of
   65,537 bytes gives 413. The signature
   timestamp alone cannot establish when someone invoked a command.
2. **Check what failed.** A correctly signed request for [another application][envelope],
   invalid UTF-8 or a repeated escaped member gives 400. A [throwing stream
   or clock][failure] gives 503. A missing trusted time also gives 503, so
   the status alone cannot identify which check stopped a request.
3. **Follow the command branch.** The [command and redelivery test][command]
   signs a type 2 guild chat-input `/lock` with a member and matching guild
   installation owner. The request passes the envelope checks and reaches
   the final 503. Changing the context or adding a user installation owner
   gives 400. The test exercises one command name. The [implementation](../../apps/bot/src/index.ts)
   ends every otherwise valid command at that same 503. It has no manifest
   check, option validation, scope continuity proof or durable admission
   store. Intake performs no write, dispatch, deferral, execution or reply
   callback. The tests observe return values. There is no database or
   delivery observer here.
4. **Count attempts separately.** The command test submits the same request
   object twice. The [concurrency test][duplicates] makes 20 signed copies
   of one command and awaits them together with `Promise.all`. All fail
   before admission. Neither exercise starts with an accepted operation,
   so neither measures durable deduplication, retry after a lost acknowledgement,
   recovery across processes or exactly-once execution.

## Compare the other sources

The [concealed reply test][reply] starts with outcomes already classified
as missing, foreign or unreadable. The formatter produces identical type 4
JSON with generic content, `flags: 64` and `allowed_mentions: {"parse":[]}`.
It omits command labels and detail markers. The other tests detect injected
details and mentions, check isolation between calls and reject an allowed
outcome. Intake never invokes this formatter. The fixture cannot establish
authorization, response timing, delivery or what a client displayed.

In the [registration lifecycle example][lifecycle] for **GB-T8.03.01.T1 (#278)**,
compare `SYN-D-BEFORE` with `SYN-D-AFTER` and separately
`SYN-G-BEFORE` with `SYN-G-AFTER`. The proposed `/board` description edit
keeps each scope's symbolic ID. Only the global example includes
`integration_types: [0]`, `contexts: [0]` and the Activity entry point.
The [verdicts](../research/guildboard-command-registration-lifecycle.md#isolated-verdicts)
leave the edit blocked without control of writes, disablement and rollout
evidence. A diff cannot authorize bulk replacement. An archive cannot
restore missing permission evidence. A missing handler readback blocks
activation. Nothing in these tables supplies intake with a registered
command manifest or proves that a write, readback or rollback happened.

## Example claim table

| Case | Result or example | Supported claim |
| --- | --- | --- |
| [Verified PING][ping] | 200 with `{"type":1}` | Synthetic PONG only |
| [Changed body][request] | 401 | Signature check rejected the change |
| [Wrong application][envelope] | 400 | Envelope rejected |
| [First `/lock`][command] | 503 | No command admission |
| [Redelivery][command] | 503 again | Same request refused twice |
| [Concurrent duplicates][duplicates] | 20 of 20 returned 503 | Zero admissions in this run |
| [Broken stream or clock][failure] | 503 | Intake failed closed |
| [Concealed replies][reply] | Identical type 4 JSON | Rendered only |
| [`SYN-D-AFTER`][lifecycle] | Same `ID-D-BOARD` | Hypothetical guild readback |
| [`SYN-G-AFTER`][lifecycle] | Same `ID-G-BOARD`, handler 2 | Hypothetical global readback |

## Evidence still needed for a real installation

[ADR 0120 §§2–3](../adr/0120-api-and-bot.md) defines signed HTTP intake,
registration and the shared command service. The [guide handoff](../discord-developer-guide.md#discord-verification-handoff)
needs independent, dated observations for each boundary.

- **Application owner and guild administrators.** In an approved
  non-production application and two controlled guilds, verify the intended
  application, installer authority, guild-only install, actual grant and
  effective role, user and channel overwrites. Test the planned
  `applications.commands` and `bot` scopes with requested permissions
  `0` against the required [membership and channel reads](../adr/0100-identity-membership-sessions.md).
  Record allowed and denied results. Picker visibility grants no authority.
- **Registration owner.** Obtain actual, separate development-guild and
  global readbacks of definitions, versions, active ID/name maps, scope
  fields and unchanged unrelated entries. Verify the global
  `PRIMARY_ENTRY_POINT` uses `DISCORD_LAUNCH_ACTIVITY` (handler 2)
  before endpoint activation. Check global behavior in the non-production
  application without a development command shadowing the global one.
  Keep production enablement and rollback subject to their own readbacks
  and permission checks.
- **Backend, bot and security reviewers.** Independently observe signed
  requests at the real endpoint, invalid and stale rejections, fresh
  [server authorization](../adr/0110-roles-permissions-onboarding.md),
  cross-guild denials and absence of unauthorized effects. Verify command
  options, invocation age and scope continuity, durable admission, callback
  acknowledgement and actual reply delivery. Compare receipts, writes and
  audit records after retries, races and restarts.
- **Guide and client reviewers.** Retain the full revision, date, environment,
  client and interface versions, redacted observations and defects under
  #428. Verify actual client display and Activity launch separately.
  GoDaddy ingress needs its own platform evidence. Keep credentials, headers,
  private identifiers and board content out of the record.

[ping]: ../../apps/bot/test/intake.test.mjs "verified raw PING and extensible fields"
[request]: ../../apps/bot/test/intake.test.mjs "reject signature, headers, method, size and timestamps"
[envelope]: ../../apps/bot/test/intake.test.mjs "reject malformed JSON, duplicate escaped members, invalid UTF-8 and wrong envelope"
[command]: ../../apps/bot/test/intake.test.mjs "all commands and redeliveries fail closed without any write or dispatch"
[failure]: ../../apps/bot/test/intake.test.mjs "stream and clock failures are safe"
[duplicates]: ../../apps/bot/test/intake.test.mjs "concurrent duplicate commands cannot be admitted"
[reply]: ../../research-fixtures/t8-command-presentation/test_concealed_replies.py "test_missing_foreign_and_unreadable_have_identical_serialized_presentation"
[lifecycle]: ../research/guildboard-command-registration-lifecycle.md#synthetic-retained-evidence-set
