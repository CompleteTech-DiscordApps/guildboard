# Provisional administrator walkthrough: lost board-creation response

This is an offline tabletop using synthetic boards, operators and outcomes. It
is not an executed product workflow. The board guide's [Manage boards claim](../board-user-guide.md#manage-boards)
is planned and unresolved. The [T0 system contract](../specifications/GB-T0-S1-system-contract.md),
[ADR 0110](../adr/0110-roles-permissions-onboarding.md) and [ADR 0120](../adr/0120-api-and-bot.md)
define the authorization and receipt rules used here; they do not establish
working product controls, interface names or production support.

## Scene and safe recovery checks

A synthetic administrator, Ada, has authority to create a board in verified
guild G-Blue. She intended a board titled `Workshop` and the response was
interrupted. The title is descriptive data, not an operation identity. Before
any retry, Ada must use an authorized recovery path, re-establish the original
verified guild and actor, and check current membership, permission and read
access to the frozen target. Reconcile using the original creation operation
identity, payload and preconditions. A matching retained receipt can confirm
that operation; an explicit refusal is a refusal; timeout, missing evidence,
access denial or incomplete recovery leaves the outcome unknown.

A receipt or other protected result is only readable when current scoped read
authority permits it. A denial does not say whether the receipt exists. A
matching receipt records acceptance in its original scope; it does not prove
that a restored or different current board contains the same state. A new
creation is permitted only after authoritative lifecycle and recovery evidence
proves both that the frozen target has never been created and that the
operation has not committed. An absent board row or absent list entry alone
cannot prove either fact.

## Synthetic decision rows

Each row is a separate hypothetical result. No row describes an observed
service response.

| Case | Synthetic evidence | Decision | Safe administrator action |
| --- | --- | --- | --- |
| CONFIRMED | Authorized read of a matching retained receipt for Ada's original operation and frozen target | Creation confirmed for that operation | Record the confirmed target identity and continue only after checking current guild and board scope. Do not create another board because the title appears twice or the list is incomplete. |
| REFUSED | An explicit, authorized refusal for the original operation | Creation refused | Keep the refusal distinct from an unknown result. Check current authority and preconditions before starting any later, intentional action. |
| UNKNOWN | Interrupted response and no authorized, conclusive receipt/lifecycle evidence | Outcome unknown; do not repeat | Preserve the original operation identity and preconditions. Do not issue a fresh creation. Ask an authorized operator to reconcile if supported evidence is unavailable. |
| SAME-TITLE | Two visible boards are both titled `Workshop`; title alone does not settle the result | Title match does not settle outcome | Compare authorized stable board identities and the frozen target. Neither title match proves success nor title difference proves failure. Never duplicate based on title alone. |
| EMPTY-LIST | Current authorized list is empty, but completeness or lifecycle coverage is not established | Absence from list does not settle outcome | Treat the list as incomplete evidence. Do not infer that creation failed or retry. Request authoritative scoped reconciliation. |
| INCOMPLETE-LIST | One `Workshop` appears but the list may omit entries or the intended target | Incomplete list does not settle outcome | Do not select by title or create another copy. Verify list completeness and target identity through an authorized source. |
| GUILD-CHANGED | Recovery now opens in G-Red instead of original G-Blue | Do not recover in a different guild | Stop. Do not query or retry the old operation in G-Red. Restore verified original guild and actor scope through an authorized flow; otherwise ask an authorized operator. |
| ACCESS-LOST | Ada no longer has current read access to the frozen target | Outcome remains unknown; ask an authorized operator | Do not infer success, refusal or absence from denial. Stop and ask an operator with independently verified current authority to inspect permitted authoritative evidence. |
| COVERAGE-UNKNOWN | Receipt inventory or historical recovery coverage cannot be verified | Outcome remains unknown; do not create again | Do not interpret a miss as proof of non-commit. Keep the original outcome pending and escalate for authoritative recovery evidence. |

## When to stop and ask for help

Stop before repeating the action if the original guild, actor, operation
identity, frozen target or preconditions cannot be verified; if the receipt
lookup is denied; if the board list may be incomplete; or if lifecycle,
receipt-inventory or recovery coverage is unavailable or uncertain. Ask an
operator whose current authority and read access are independently verified to
reconcile the original operation from authoritative lifecycle and receipt
evidence. The operator must not infer the result from title, list absence,
interruption or a denial. If the original scope cannot be re-established, leave
the outcome unknown. Only complete affirmative proof of a never-created target
and never-committed operation can authorize a new creation attempt.

## Local evidence

The companion `unittest` checks the expected decision rows, required recovery
cautions and local links. It is documentary fixture evidence only. It does not
exercise a running service, actual administrator permissions, Discord, a
browser, production support or a database recovery. Those remain unproven and
require the relevant feature owners and authorized platform verification.
