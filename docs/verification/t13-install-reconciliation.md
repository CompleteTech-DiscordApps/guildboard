# GB-T13 interrupted Discord installation reconciliation exercise

**Evidence level: synthetic. Product verification: pending.** This exercise
uses invented observations to help an authorized application owner decide
whether an interrupted setup step is understood well enough to repeat. It does
not inspect an account, call an API, choose permission bits, change reviewed
claims, or establish real Discord behavior. The expected decisions follow the
accepted [ADR 0120](../adr/0120-api-and-bot.md) and its identity and policy
boundaries in [ADR 0100](../adr/0100-identity-membership-sessions.md) and
[ADR 0110](../adr/0110-roles-permissions-onboarding.md); the fixtures are not
observed product results.

## Use the exercise

Keep these four questions separate throughout the exercise:

1. **Intended application and guild:** Which application and guild did the
   authorized owner mean to configure? These are the intended targets, not
   proof of what was installed.
2. **Observed installation state:** What does an authorized, current readback
   show about installation in that guild? A cancelled or uncertain step does
   not prove either success or failure.
3. **Command registration:** Are the expected command definitions registered
   in the intended scope, according to an authorized readback? A visible
   command can be cached or exposed by Discord settings and does not prove
   Guildboard authorization.
4. **Current runtime permission:** Does the server have fresh evidence and
   allow this actor to perform this action in this scope now? Installation,
   registration and picker visibility do not grant Guildboard authority.

Only the authorized application owner should obtain installation and
registration readbacks through an approved, access-controlled process. A guild
administrator may supply current guild-side evidence within their authority.
Do not request credentials, tokens, screenshots containing private details, or
permission to inspect another person's account. Record only redacted synthetic
observations in this exercise.

## Synthetic observations

Each card is an independent fictional case. For every card, decide whether an
owner has enough evidence to repeat a step. The expected decisions are checked
against a separate table in the companion test.

### CANCELLED

**Intended application and guild:** The owner meant application `app-demo` in
guild `guild-demo`.

**Observed installation state:** The owner reports cancelling the install
flow before its final screen. No current installation readback is available.

**Command registration:** A prior note says commands were being prepared, but
there is no current scope-specific readback.

**Current runtime permission:** No invocation or current server authorization
observation exists.

**Decision:** Stop; installation is not confirmed. Before retrying, the
authorized owner must verify the intended application and guild and inspect
current installation state. Do not assume cancellation left no installation,
or that it completed.

### WRONG-GUILD

**Intended application and guild:** The owner intended `app-demo` in
`guild-demo`.

**Observed installation state:** A synthetic readback shows an installation
associated with `guild-other`; there is no readback for `guild-demo`.

**Command registration:** A command is visible while inspecting
`guild-other`; registration for `guild-demo` is unknown.

**Current runtime permission:** No current authorization decision exists for
the intended guild.

**Decision:** Stop; the intended guild is not established. The authorized
owner must verify the application identity, intended guild, and each guild's
installation and command-registration state before doing anything again. Do
not infer that a command seen in one guild is registered in another.

### MISSING-GRANT

**Intended application and guild:** The owner intended `app-demo` in
`guild-demo`.

**Observed installation state:** A synthetic owner readback identifies the
application in the intended guild, but the expected installation authorization
evidence is absent or incomplete.

**Command registration:** The readback is unavailable, so command registration
cannot be established from this observation.

**Current runtime permission:** No current server-side decision exists. The
installation observation does not grant an actor a Guildboard capability.

**Decision:** Stop; the required installation authorization is unconfirmed.
The authorized owner must identify which installation evidence is missing and
check current state before repeating any authorization step. Do not infer an
effective runtime permission from an install screen or a remembered setup.

### VISIBLE-NO-AUTHORITY

**Intended application and guild:** The owner intended `app-demo` in
`guild-demo`.

**Observed installation state:** The synthetic record identifies the intended
guild, but does not establish current actor membership or other fresh server
evidence.

**Command registration:** A command is visible in the client's command
picker. Its visibility alone does not establish the current registered
definition or permission to invoke it successfully.

**Current runtime permission:** The server-side authorization outcome is
unknown. Under ADR 0120, picker visibility and Discord-provided permission
hints are not Guildboard authority; the action must pass current server-side
identity, membership and policy checks.

**Decision:** Stop; visibility does not authorize. Do not repeat or attempt a
mutation to test access. The authorized owner must verify scope and registration
readback, while the responsible service owner must establish current runtime
authorization through an approved test when one exists.

### READBACK-UNAVAILABLE

**Intended application and guild:** The owner intended `app-demo` in
`guild-demo`.

**Observed installation state:** A previous write may have completed, but the
owner's readback is unavailable. The observed state is unknown.

**Command registration:** Registration readback is also unavailable. Do not
send another write merely because the first result could not be read.

**Current runtime permission:** No authoritative current decision is
available; absence of readback is not a denial and not an allow.

**Decision:** Unknown; do not repeat. The authorized owner first needs
readback of the affected installation and registration state, and evidence
that the readback is current and scoped to the intended application and guild.
If the state cannot be established, leave the outcome unresolved and escalate
to the responsible owner.

### ALL-READBACKS-CONFIRMED

**Intended application and guild:** The authorized owner has verified the
intended application and guild.

**Observed installation state:** Current authorized evidence confirms the
expected installation in that guild.

**Command registration:** Current scope-specific readback confirms the
expected definitions and associated entry point.

**Current runtime permission:** A separate, approved check confirms current
server-side identity, membership and action-specific policy for the actor.

**Decision:** Proceed only with the authorized owner and the verified next
step. These confirmations do not authorize broader permissions or a different
guild, application, actor or action. Runtime authority remains subject to the
server's current checks.

## Independent expected decision table

| Case | Expected decision | Reason |
| --- | --- | --- |
| CANCELLED | STOP; INSTALL NOT CONFIRMED | Cancellation plus missing current readback leaves installation state unknown. |
| WRONG-GUILD | STOP; INTENDED GUILD NOT ESTABLISHED | Evidence for another guild cannot establish the intended guild's state. |
| MISSING-GRANT | STOP; REQUIRED INSTALL GRANT UNCONFIRMED | Incomplete authorization evidence cannot justify repeating a step or imply runtime authority. |
| VISIBLE-NO-AUTHORITY | STOP; VISIBILITY DOES NOT AUTHORIZE | Command visibility is not a server-side permission decision. |
| READBACK-UNAVAILABLE | UNKNOWN; DO NOT REPEAT | An uncertain write needs readback before any retry. |
| ALL-READBACKS-CONFIRMED | PROCEED ONLY WITH AUTHORIZED OWNER | The distinct intended scope, installation, registration and runtime checks are confirmed. |

The table is the independent expected result used by
`tests/verification/test_t13_install_reconciliation.py`. An unknown remains
unknown; it must not be converted to success or failure to make the exercise
progress.

## Activity launch and bot installation

The accepted contract in [ADR 0120 §2](../adr/0120-api-and-bot.md) records a
`DISCORD_LAUNCH_ACTIVITY` entry point and separately defines a guild
installation and registration flow for bot commands. In this exercise, those
are separate evidence paths: an Activity launch does not install the bot and
does not establish command registration or an actor's runtime permission. A
bot installation observation does not establish that the Activity launched or
that its entry point is configured. Actual Discord behavior remains unproven
here. Verify each path with its own authorized evidence and keep the intended
application and guild attached to each observation.

## Evidence before repeating a step

Before an authorized application owner repeats any installation or
registration step, they need evidence that identifies the intended application
and the intended guild, a current installation readback and command
registration readback for the affected scope, and the outcome of the previous
attempted write where one may have occurred.
For destructive or replacing registration work, ADR 0120 additionally calls
for the required affected-command and guild-overwrite evidence before action.
If readback is unavailable or ambiguous, do not repeat the write; preserve the
unknown outcome and escalate to the owner responsible for the affected state.

Before anyone relies on a visible command, an authorized service owner must
separately establish effective runtime authorization, including current
server-side identity, guild membership and action-specific policy evidence.
The owner performing setup must not treat
client visibility, installation, a stale observation, or a prior successful
action as current runtime permission. Do not repeat a user-visible action to
discover whether authority exists.

## Local evidence and limits

Run the focused documentary check from the repository root:

```sh
python3 -I -B tests/verification/test_t13_install_reconciliation.py -v
```

The check compares each synthetic decision with the independently written
expected table and checks that each case keeps intended scope, observed
installation, registration and runtime authorization distinct. It checks
document links by repository conventions only indirectly; it does not execute
Discord, an Activity, a bot, an API request, or an authorization boundary.
No account access or live account was used. Actual installation, registration,
supported-client behavior and runtime permission remain unproven in Discord;
they are not proven in Discord by this exercise.
the authorized application owner and relevant service owners must collect
those observations in the approved environment.
