# Provisional board archive and recovery rehearsal

**GB-T13.02.02.V1 — synthetic paper exercise; all observation status is unrun.**
This exercise starts from the board guide's [management claim](../board-user-guide.md#manage-boards),
which is marked planned and has no evidence in the [claim register](../evidence/GB-T13-02-02-T1-guide-claims.json).
The guide says archiving is planned as reversible and deletion requires separate
authorization and explicit confirmation. Those are claims to verify on a future
candidate, not proof of implemented controls. The exercise does not add a
lifecycle design or prescribe a UI, command, database operation, or recovery
control.

Use the accepted [T0 authority boundary](../adr/0001-editor-activity-vps-direction.md)
and the [T5 board lifecycle scope](../workstreams/T5.md#capability-scope) as
constraints. The T5 workstream records archive, restore, and default behaviors
as work to implement and verify. The channel-default implementation handoff
says clearing and reassignment semantics remain undecided. Keep that policy
unsettled throughout this exercise. An archive rehearsal does not prove a
backup restore, and lifecycle recovery does not mean reverting document
contents or deleting data. Actual workflow, durable state, audit events,
retention, stale socket handling, and supported-client behavior remain unproven.

## Synthetic setup

Use only these paper identities and labels:

- `Admin-A`: synthetic guild administrator. Treat authority as unverified until
  the candidate supplies current, scoped evidence for each action.
- `Moderator-M`: synthetic moderator. Do not assume moderator authority includes
  archive or recovery authority.
- `Board-A`: intended board in `Guild-A`; it is the archive target.
- `Board-B`: a second board in `Guild-A`, kept separate from `Board-A`.
- `Guild-Z`: an unrelated synthetic guild with its own `Board-Z`.
- `Channel-C`: a synthetic channel in `Guild-A` whose current default is
  recorded as `Board-A` for the exercise. This starting value is fixture input,
  not a claim about product defaults.

Before a branch, write down the candidate revision, current actor authority,
verified guild and board scope, visible lifecycle state, current channel-default
mapping, and the source and freshness of each observation. If the candidate,
current authority, scope, lifecycle state, or reliable evidence is unavailable,
mark the branch blocked or unknown. Do not infer `Board-B` or `Board-Z` state
from an observation of `Board-A`.

## Branches

Run each branch independently using only an available candidate workflow. The
expected outcomes are paper expectations for evidence collection, not claims
about a running product. Record an outcome only when the candidate exposes
sufficient authoritative evidence to the currently authorized observer.

| Branch | Paper setup and expected handling | Checks and evidence to record | Status |
| --- | --- | --- | --- |
| ARCHIVE-CONFIRMED | `Admin-A` proposes archiving `Board-A` in `Guild-A`. First verify current archive authority and the exact guild/board target. Treat the action as confirmed only when the candidate provides an authoritative confirmed result. | Capture the confirmation source, actor authority, scoped lifecycle state and available audit evidence. Inspect `Board-B` independently; check that no observation or result crosses into `Guild-Z`/`Board-Z`. Record the channel mapping without assuming archive reassigns it. | UNRUN |
| CONFIRMATION-MISSING | `Admin-A` submits the synthetic archive request, but the confirmation step or result is absent. | Stop. Do not treat a prompt, timeout, missing response, or local display as confirmation. Inspect current authority and authoritative state before any later action. The expected paper result is no mutation unless evidence proves otherwise; record the evidence needed to establish that. | UNRUN |
| ACCESS-LOST | The archive request is submitted, then `Admin-A` loses access before checking the result. The commit outcome is unknown. | Do not retry. Preserve the unknown outcome and seek an owner whose current authority is independently verified who can inspect the scoped authoritative state and audit evidence. Record whether access was lost, what can still be observed, and who supplied it. A denied read does not establish archive or non-archive. | UNRUN |
| RECOVERY-AUTHORIZED | An authorized synthetic actor is independently established for recovery after `Board-A` is confirmed archived. | Verify current authority, guild/board scope, and the recorded archived state before proceeding. Record the candidate's authoritative lifecycle result and audit evidence. Recovery here concerns board lifecycle availability; it does not prove or perform a reversion of document contents, backup restore, or data deletion. | UNRUN |

## Inspect before retrying

After missing confirmation or access loss, stop before repeating the lifecycle
action. An actor with current authority must inspect the authoritative lifecycle
state for the exact `(Guild-A, Board-A)` scope, its freshness and relevant audit
outcome, then record who made the observation and what it establishes. Check
whether a prior action is confirmed, denied, or still unresolved. If current
authority or authoritative state cannot be established, keep the result unknown
and escalate to the T2 authorization and T5 lifecycle owners. Do not use a
second request to discover whether the first one committed.

Inspect `Board-B` and `Guild-Z` independently within their own authorized
scopes. A `Board-A` result cannot establish their state or access. Do not expose
whether foreign-scope boards exist to an actor who cannot read them.

## Channel default remains unsettled

Record `Channel-C → Board-A` as the synthetic starting fixture only. After an
archive or lifecycle recovery, inspect the channel-default mapping separately
and only through an authorized, scoped observation. Do not infer that the
mapping is cleared, retained, reassigned to `Board-B`, or restored automatically.
The T5 handoff says clear-default and reassignment policy is unresolved; leave
the result and policy question open and route it to T2/T5 owners. Do not change
the mapping as part of this rehearsal.

## Evidence worksheet

All rows start **UNRUN**. When owners later run this against a candidate, record
only redacted synthetic evidence and keep the candidate revision and environment.
A documentary check or local fixture does not promote a guide claim to supported.

| Branch | Candidate revision / environment | Authority and scope evidence | Observed lifecycle result / audit reference | Board-B and Guild-Z checks | Channel-C mapping observation | Owner / next step | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ARCHIVE-CONFIRMED | — | — | — | — | — | — | UNRUN |
| CONFIRMATION-MISSING | — | — | — | — | — | — | UNRUN |
| ACCESS-LOST | — | — | — | — | — | — | UNRUN |
| RECOVERY-AUTHORIZED | — | — | — | — | — | — | UNRUN |

## Limits and handoff

This paper exercise and its companion unittest check local document references
and required branch safeguards only; they do not prove product behavior. They do not execute a Guildboard workflow,
prove authorization, concurrent fencing, audit persistence, board visibility,
channel-default behavior, deletion, backup restore, content history, or Discord,
browser, database, or GoDaddy behavior. The board guide's `manage-boards` claim
remains planned with no evidence. T2/T5 owners must settle and implement the
applicable policy; the #435 guide verification owner and relevant consumers must
collect candidate and supported-client observations. The channel-default
reassignment policy remains unsettled.
