# Cooperative edit rehearsal

**GB-T13.02.02.V1 — synthetic paper exercise.** Two authorized writers
change different objects, then prepare competing changes to one object while
a viewer observes. This is a rehearsal of what participants should compare;
it does not assert that a Guildboard workflow or control exists. Use synthetic
labels and content only. No real accounts are needed.

The board guide marks [drawing and conflict behavior](../board-user-guide.md#join-and-draw)
unresolved and [save status and history](../board-user-guide.md#save-and-history)
planned. The same-object conflict outcome stays unresolved here. Do not choose
a winning edit, infer acceptance from visibility, or invent a shortcut.
The [proposed realtime ADR](../adr/0200-realtime-protocol-and-contracts.md)
does not settle editor or UI behavior; the
[T7 state contract](../workstreams/T7.md#versioned-state-and-errors) is a
source for distinguishing draft, pending, unknown and accepted states, not
evidence of an integrated product. The local checks below verify exercise
coverage and references only. [GB-T13.02.02.V1 (#435)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/435)
execution and acceptance remain pending.

## Paper setup

Use one synthetic board, `Board-A`, and three separate roles:

- **Writer-A** and **Writer-B** each begin with authorized write access.
- **Viewer-V** can observe the board but has no write authority.
- Use objects `Object-A` and `Object-B`, then `Shared-Object`. Give each a
  short synthetic starting description and record it before the exercise.

Treat each participant's local preview, any change visible to another
participant, and a confirmed saved revision as separate observations:

| Observation | What to record | What it does not establish |
| --- | --- | --- |
| Local preview | The edit as it appears to its author before a confirmed result. | Durable acceptance or what another participant can see. |
| Visible change | What a different role can currently observe on its board view. Record observer and order. | A durable save; visibility may precede confirmation. |
| Confirmed saved revision | An authoritative confirmation and its board revision, when the candidate provides them. | The result of a different pending operation or a resolution of a same-object conflict. |

If no candidate or authoritative revision is available, write `not observed`
or `unknown`; do not fill gaps with assumed product behavior.

## Shared timeline

Record the expected prompt and actual observation at each step. These are
paper prompts, not executable product instructions.

| Step | Shared event | Writer-A | Writer-B | Viewer-V |
| --- | --- | --- | --- | --- |
| 0 | Establish starting state and roles. | Record write access and both objects' starting state. | Independently record the same starting revision and object state. | Record read-only access and the state currently visible. |
| 1 | **Different objects:** prepare a change to `Object-A` and a separate change to `Object-B`. | Mark the `Object-A` local preview. | Mark the `Object-B` local preview. | Note which changes, if any, become visible and in what order. |
| 2 | Compare the different-object changes. | Record any visible change and any confirmed saved revision separately. | Do the same for its own and Writer-A's change. | Record visible state and any confirmation actually available to a viewer. |
| 3 | **Same object:** both prepare distinct proposed changes to `Shared-Object` from the recorded starting state. | Record its own proposal and base revision. | Record its own proposal and base revision. | Observe the proposals only if they become visible; do not rank them. |
| 4 | **Delayed response:** delay Writer-A's response after its same-object attempt. | Mark the outcome as **unknown** while confirmation is delayed. Do not resubmit or call it saved. | Record any intervening visible event without treating it as Writer-A's confirmation. | Record what is visible and whether a durable revision can actually be confirmed. |
| 5 | **Intervening deletion:** while that response is delayed, introduce a deletion of `Shared-Object` as a separate synthetic event. | Preserve the unresolved original attempt and note that the object is now reported deleted or its state is unavailable. | Record the deletion observation and its source; do not infer how it resolved the earlier proposal. | Record whether the deletion is visible and whether a confirmed revision exists. |
| 6 | **Writer becomes read-only:** change Writer-B to read-only while connected, using a supplied paper prompt. | Keep its own permission and operation outcome separate. | Stop preparing or submitting writes once read-only is observed; record any already-pending outcome as unresolved. | Record the visible permission change only if observable. Do not infer server enforcement from a display. |
| 7 | Reconcile the final authorized state. | Compare only state available under current authority; list unknown operations. | Do not attempt a fresh write while read-only. Ask an authorized owner to check any pending result. | Compare the readable final state and identify information it cannot access. |

The deletion and read-only transition are prompts for discussion, not a
prescription for ordering or conflict resolution. In particular, this exercise
does not decide whether an earlier same-object proposal is rejected,
transformed, retained, or otherwise resolved. Keep that result unresolved
unless an accepted candidate contract and authorized evidence settle it.

## Role instructions

### Writer-A instructions

Keep a separate record for the different-object change and the same-object
attempt. Mark the latter pending or unknown when the response is delayed. Do
not interpret a local preview, another participant's visible change, or the
intervening deletion as confirmation of your attempt. Before any retry, seek
authorized reconciliation of the original operation and current board state.

### Writer-B instructions

Record the `Object-B` change separately from your `Shared-Object` proposal.
When the paper prompt changes your access to read-only, stop writing. A
visible control state does not prove backend authorization. Do not replay an
uncertain pending operation as a new edit; ask an authorized owner to reconcile
it against current state.

### Viewer-V instructions

Observe only the state available to a viewer. Keep visible changes separate
from confirmed saved revisions and identify which role supplied each
confirmation. Do not infer a hidden operation's outcome, choose between the
writers' proposals, or advise a writer to retry an unresolved operation.

## Compare and stop

Each role should compare its observations with the final state it is currently
authorized to read. Note the board revision and source when available; compare
object identity, deletion status and visible content without assuming that a
local preview became part of the accepted board. A read-only participant
compares only what remains authorized to view. Disagreement or missing evidence
stays unresolved.

**Stop and seek help** from an authorized board or service owner when the
original operation's outcome is unknown, the current revision or deletion
state cannot be verified, roles disagree about the authorized final state, or
the read-only transition is unclear. Do not submit a substitute edit, repeat
the uncertain attempt, restore the deleted object, or choose a winning edit
until an authorized owner has reconciled current state and permissions through
an accepted workflow.

## Observation record

Keep notes synthetic. Record `not observed` where the exercise has no candidate
or proof source.

| Step | Role | Local preview | Other participant's visible change | Confirmed saved revision/source | Permission state | Unresolved question / owner |
| --- | --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |

## Limits and handoff

This paper exercise does not execute an application or establish concurrent
editing, conflict resolution, deletion ordering, read-only enforcement,
durability, Discord behavior, browser behavior or accessibility acceptance.
Local unittest checks establish only that the scenario prompts and local
references are present. Actual execution and issue acceptance remain pending
under [GB-T13.02.02.V1 (#435)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/435).
Feature owners must provide an accepted candidate and contract; the guide
verification owner must record exact candidate revision, environment, actual
observations and outstanding checks. Discord and real-device results need
their respective environments and evidence.
