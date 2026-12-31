# Provisional tabletop: reconnect after restore with an unknown save

This is a fictional, offline example for a board participant and an
administrator. It follows the [board guide's save and history guidance](../board-user-guide.md#save-and-history),
the [T0 system contract](../specifications/GB-T0-S1-system-contract.md) and
the [T5 persistence and recovery contract](../specifications/GB-T5-S1-persistence-recovery-contract.md).
Those documents describe planned contracts; this tabletop does not show a
working product, actual controls, or a live recovery result. Use only synthetic
names and events.

## Set the scene

In a fictional guild, participant P can read Board A and has current write
authority there. P makes edit E1 and receives its durable receipt. P then makes
edit E2. The connection is interrupted after E2 may have committed but before
P receives its result. An authorized administrator restores an earlier
checkpoint for Board A, creating a new active lineage. P reconnects afterward.

Board B has a similar display name to Board A, but it is a separate board with
a different scoped board ID. A familiar name does not identify the target or
grant access. P must establish the intended guild and board and current read
access before receiving protected state or receipt-dependent results.

## Reconcile each result

Each row is a separate possible outcome for the original E2 identity. “Displayed
board” means only the accepted state P may render after a complete, authorized
current-lineage snapshot and its required tail have been validated. A local
draft or a historical receipt does not establish that state.

| Scenario | Expected outcome | What P and the administrator can infer |
| --- | --- | --- |
| RECEIPT | OLD EDIT COMMITTED; CURRENT BOARD NOT SETTLED | If current identity and read checks pass and the exact original E2 identity and digest return a retained receipt from the retired lineage, that receipt settles E2's historical commit. It does not apply E2 to the restored lineage, advance that lineage, or say the displayed board contains E2. Rejoin and validate the active lineage before describing its state. |
| UNKNOWN | OUTCOME UNRESOLVED; KEEP ORIGINAL IDENTITY | A timeout, missing result, or unavailable evidence does not establish commit or rejection. Keep E2's original operation identity, digest, and preconditions for an authorized reconciliation or verified retry of that same action if available. Do not make a fresh copy. |
| READ-DENIED | NO PROTECTED RESULT; OUTCOME STILL UNRESOLVED | Loss of read access prevents protected board and receipt results from being released. It does not prove E2 committed, failed, or never existed. Stop; do not infer the restored content or retry using another identity or board. |
| OLD-NO-RECEIPT | LINEAGE CHANGED; NO REPLAY | If an authorized lookup establishes no retained receipt for E2 and the old-lineage intent is rejected as `LINEAGE_CHANGED`, that settles that the old intent was not accepted under the contract. It does not authorize replay. After reconciling current state, P may deliberately create a new intent only with current write authority, current-lineage preconditions, and a new operation identity. |
| BOARD-B | BOARD A RESULT DOES NOT SETTLE BOARD B | A receipt or snapshot for A says nothing about B. Verify B's exact scoped identity and read permission independently. Similar names are not proof that the boards are the same. |

E1's confirmed receipt remains evidence that E1 was accepted in its original
lineage, even if the restored checkpoint predates it. E1's receipt does not
claim that E1 is present in the active restored board. E2 is separate: only an
authorized exact receipt settles its historical commit; an authorized old
lineage rejection can settle it as not accepted; missing evidence or read
denial leaves its result unresolved.

The participant can describe the displayed board only after reconnecting with
current authority and validating a complete snapshot and ordered tail for the
active lineage. Until then, do not label a partial view, cached image, local
draft, or old receipt as the current saved board. If the active board has been
validated and P still has current write authority, a deliberate new edit can
use the current lineage and current state as its preconditions. It is not a
retry or automatic replay of E2.

## Stop and handoff

Stop if board identity, current identity, read access, lineage, receipt, or
snapshot completeness cannot be verified. No denial or unavailable result
settles protected history. Do not automatically replay an old intent into the
restored board. A verified receipt settles only its matching historical edit;
the current board is established separately by authorized reconciliation.
There is no automatic replay.

The board guide describes these workflows as planned. The T0 and T5 documents
are proposed contracts in this repository, and their durable storage,
authorization, client reconciliation, and actual checkpoint restore behavior
are not proven by this example. T5/T7 and the relevant identity and release
owners must verify implementation and approved participant workflows. Real
Discord clients, devices, server behavior, and live recovery remain untested.

## Local evidence

Run `python3 -B -m unittest discover -s tests/verification -p test_t13_save_after_restore.py -v`.
The companion unittest checks local links, distinct scenario outcomes, and
wording against altered examples. It checks this document only; it does not
execute restore, authorization, persistence, or participant behavior.
