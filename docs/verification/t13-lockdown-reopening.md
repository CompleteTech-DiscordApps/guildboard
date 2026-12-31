# Provisional exercise: reopening after emergency lockdown

**GB-T13.02.02.T1 (#434) · Evidence level: synthetic · Product verification: pending.**
This offline exercise follows one moderator, Mira, and two participants, Ana
and Bo. It describes expected decisions from the accepted [T2 authority
contract](../adr/0110-roles-permissions-onboarding.md#d6-restrictions-and-lockdown)
and the [provisional board guide](../board-user-guide.md#lock-and-modes). It
does not describe an observed product workflow or promise any control,
indicator, button, command, or client behavior.

## Scope and starting facts

The exercise concerns Board A only. Board B is deliberately left outside it:
no one checks, opens, changes, or draws on Board B, and nothing here establishes
its visibility, mode, lockdown state, or anyone's permissions there.

Assume Mira has freshly verified the scoped authority needed to engage emergency
lockdown on Board A and, later, the separate `configure` capability needed to
lift it. These are scenario premises, not role-name shortcuts: a moderator
capability by itself does not authorize lifting a lockdown. Assume Ana and Bo
can read Board A at the start. Their edit permissions are checked separately.

Emergency lockdown is distinct from T6's `locked` board mode. During emergency
lockdown, reading can continue while new edits, draw requests, request
approvals, and grant issuance are denied. Lockdown clears pending requests and
voids active grants. Lifting the lockdown does not restore those grants. The
board mode still needs its own current check; this exercise does not settle
mode behavior.

## Walk through the sequence

### 1. Confirmed lock on Board A

Mira engages emergency lockdown for Board A. Treat the lock as confirmed only
when an authorized, current scoped check establishes that the persisted
lockdown is on. Once confirmed, Ana and Bo do not draw, and Mira does not
approve a draw request or issue a grant. A successful read check only permits
reading; it does not permit editing. An edit committed before the lockdown
fence remains accepted, but that earlier edit does not authorize a later one.

Board B remains outside this exercise even if it is in the same guild. Board A's
confirmed lockdown says nothing about Board B.

### 2. Unlock with no confirmed outcome

Mira submits an authorized lift for Board A but receives no confirmed result.
The outcome is unknown: neither the missing result nor an old permission
indicator proves that the lockdown was lifted. Everyone stops drawing on Board
A. Mira does not submit a new lift as a fresh action. She waits for an
authorized reconciliation of the original action and current lockdown state;
if that cannot be verified, the exercise stays stopped.

### 3. Verified reopening and fresh checks

Suppose authorized reconciliation establishes that the original lift committed
and a current scoped check establishes that emergency lockdown is off. This
verifies reopening from emergency lockdown only. It does not establish a board
mode, a participant's read access, or a participant's edit access.

Before either participant resumes drawing, obtain a fresh permission decision
for that participant on Board A. Check current identity and membership, scoped
read access, policy and restrictions, emergency-lockdown state, board mode, and
the effective edit authority required by the accepted contracts. If a required
fact is missing, stale, or unavailable, stop. Do not infer edit permission from
being able to read, from the moderator's successful lift, or from a displayed
permission indicator.

### 4. Bo's access changed while the board was locked

In this branch, the fresh check says Bo can still read Board A but no longer has
effective edit authority. Bo's view may still show an old permission indication
from before the access change. That indication is stale information; it is not
authorization. Bo may read under the current read decision, but must not draw.
Mira routes the access question to the authorized owner of the relevant
membership, mapping, restriction, or board policy. No one restores a grant by
guessing; the T2 contract says lockdown voids active grants and lifting does
not restore them.

Ana also needs her own fresh scoped check. If it establishes current read and
edit authority, the lockdown is off, and the current board mode permits editing,
Ana may resume drawing. If any of those conditions is unknown or denied, she
stops. Mira's outcome and Ana's outcome do not transfer to Bo.

## Decision table

Each row is an independent point in the sequence. “Allowed next step” describes
only this exercise and does not imply a product control exists.

| State established | What it means | Allowed next step |
| --- | --- | --- |
| Board A lockdown confirmed on | Board A edits and grant/request actions are denied; a permitted read remains a read only. | Stop drawing on A. Reconcile policy through an authorized scoped check. Leave B alone. |
| Lift outcome unconfirmed | Lockdown state after the lift is unknown. | Stop drawing. Reconcile the original lift and current state through an authorized flow; do not create a fresh lift action. |
| Board A lockdown confirmed off | Emergency lockdown is off; mode and individual access are still separate facts. | Freshly check each participant's scoped read and edit authority and current mode before any drawing. |
| Bo can read A but cannot edit A | Read access does not imply edit access; an old displayed permission indication is stale. | Bo may read only as currently authorized. Do not draw; route the access question to its authorized owner. |
| Ana's fresh check permits read and edit, and current mode permits editing | Ana has current permission for this scoped action. | Ana may resume drawing on A. Recheck after another access or policy change. |
| Any required check is denied, stale, or unavailable | The required authority is not established. | Stop the affected action and wait for an authorized current scoped result. |
| Board B | No state or permission for B was established by this exercise. | Take no action on B under this exercise. |

## Unresolved behavior and evidence

T6 mode behavior remains unresolved here. The exercise cannot establish whether
Board A is `open`, `moderated`, or `locked`, or which mode-specific edit rule
applies after emergency lockdown is lifted. The relevant [T6 workstream
handoff](../workstreams/T6.md#collaboration-modes-grants-and-lockdown) records
implementation and real-environment verification as open. Keep drawing stopped
until a fresh check establishes the current mode and effective edit authority.

The companion offline test checks the scenario coverage, safe next steps, and
local links and anchors in this document. It checks prose only; no Discord
client, server, device, account, permission indicator, or runtime behavior was
tested. [ADR 0110 D2](../adr/0110-roles-permissions-onboarding.md#d2-order-of-checks-and-public-outcomes)
and [D7](../adr/0110-roles-permissions-onboarding.md#d7-policy-generation-and-immediate-revocation)
own current authorization and generation fencing. The guide's lockdown
instructions remain provisional pending implementation and participant
verification.
