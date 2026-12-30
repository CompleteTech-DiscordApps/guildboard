# Guildboard command registration lifecycle evidence crosswalk

**GB-T8.03.01.T1 · synthetic source-bound reconciliation · 2026-12-29**

This document is an explanatory, hypothetical example. It is not a genuine
readback, snapshot, permission record, registration, rollback, or operational
procedure. Every ID, version, definition, scope, and evidence label below is
symbolic. No live application or account is represented.

## Source crosswalk

| Source | Relevant record | Effect on this crosswalk |
| --- | --- | --- |
| [T8 workstream](../workstreams/T8.md), GB-T8 / Discord bot capability | The bot work includes least-privilege slash registration, separate development-guild and production handling, interaction verification, and acceptance still requires actual implementation and evidence. | A written example cannot establish implementation or acceptance. |
| [T8 bot administration research](t8-bot-administration-research.md), dated 2026-10-26, lines 79–91 | Preserve IDs/schema versions and read back definitions before global rollout; diffing a full manifest does not authorize bulk overwrite because unrelated command types, including the Activity entry point, may be replaced; preserve prior definitions; no registration or portal change occurred. The cited lines also defer automatic permission-overwrite management. | Treat a manifest diff as evidence for review only. It grants no authority for a scope-wide write. |
| [ADR 0120](../adr/0120-api-and-bot.md), §2, “Command registration and rollback” and “Staged rollout” | Read back and snapshot IDs, versions, entry-point definition and handler; use targeted writes only; keep scope-specific payload fields; require overwrite evidence before replacing, renaming, or deleting an ID; verify same entry point and handler and each scope readback. | Classify each hypothetical transition independently and block any transition with missing prerequisites. |

## Synthetic retained evidence set

The labels in this section name hypothetical artifacts only. They stand for
the evidence a reviewer would need to inspect; they do not assert that such
artifacts exist in a real system.

| Label | Hypothetical contents and purpose |
| --- | --- |
| `SYN-D-BEFORE` | Complete development-guild readback: six chat-input commands, an unrelated command, their symbolic IDs, versions and definitions, plus guild identity/scope. |
| `SYN-D-AFTER` | Hypothetical development-guild readback after the compatible `/board` edit; used to compare the affected ID and definition and confirm unrelated entries remain. |
| `SYN-G-BEFORE` | Complete global readback: six chat-input commands, an unrelated command, global scope fields, and the Activity `PRIMARY_ENTRY_POINT` definition and handler. |
| `SYN-G-AFTER` | Hypothetical global readback after the compatible `/board` edit; used to verify the same ID, global scope fields, unrelated entry, and Activity entry point/handler. |
| `SYN-STRUCTURAL-DIFF` | Field-by-field comparison of before/after definitions and scope fields, with an explicit inventory reconciliation. A difference is not itself write authorization. |
| `SYN-ID-MAP` | Symbolic old-to-active ID mapping for each affected command. Compatible edit maps an ID to itself. No replacement mapping is approved by this example. |
| `SYN-PERM-COMPLETE` | Hypothetical restricted evidence of current and intended role, user, and channel overwrites, including inherited application settings, for each affected scope and guild using an affected global ID. Required before a destructive ID transition. |
| `SYN-PERM-INCOMPLETE` | Hypothetical partial overwrite evidence with at least one affected guild/scope absent. It cannot support replacement, rename, or deletion. |
| `SYN-ROLLBACK-ARCHIVE` | Hypothetical archived prior-good definitions. It does not contain complete overwrite evidence or prove that old IDs remain active or that overwrites can be restored. |

## Synthetic manifest inventory

The command definitions below are intentionally abbreviated but consistently
distinguish the six names, symbolic IDs, definition versions, and scope fields.
`Def A` and `Def B` mean hypothetical closed definition shapes; the only
compatible edit shown changes the human-readable description of `/board` and
keeps its options and behavior shape. `vA` and `vB` are symbolic version labels,
not Discord version values.

| Name / entry | Development guild before → after | Global before → after |
| --- | --- | --- |
| `/setup` | `ID-D-SETUP`, `vA`, `Def A` → same ID, version, definition | `ID-G-SETUP`, `vA`, `Def A`, `integration_types:[0]`, `contexts:[0]` → unchanged |
| `/board` | `ID-D-BOARD`, `vA`, `Def A` → same ID, `vB`, `Def B` | `ID-G-BOARD`, `vA`, `Def A`, `integration_types:[0]`, `contexts:[0]` → same ID, `vB`, `Def B`, same fields |
| `/lock` | `ID-D-LOCK`, `vA`, `Def A` → unchanged | `ID-G-LOCK`, `vA`, `Def A`, `[0]` / `[0]` → unchanged |
| `/unlock` | `ID-D-UNLOCK`, `vA`, `Def A` → unchanged | `ID-G-UNLOCK`, `vA`, `Def A`, `[0]` / `[0]` → unchanged |
| `/grant` | `ID-D-GRANT`, `vA`, `Def A` → unchanged | `ID-G-GRANT`, `vA`, `Def A`, `[0]` / `[0]` → unchanged |
| `/revoke` | `ID-D-REVOKE`, `vA`, `Def A` → unchanged | `ID-G-REVOKE`, `vA`, `Def A`, `[0]` / `[0]` → unchanged |
| Unrelated chat-input entry | `ID-D-UNRELATED`, `vA`, `Def A` → unchanged | `ID-G-UNRELATED`, `vA`, `Def A`, `[0]` / `[0]` → unchanged |
| Activity entry point | Not part of the guild command set in this example. | `ID-G-ACTIVITY`, `vA`, `PRIMARY_ENTRY_POINT`, `DISCORD_LAUNCH_ACTIVITY` (handler `2`) → unchanged and explicitly read back |

For development-guild commands, the scope is that one symbolic guild and the
global-only `integration_types` and `contexts` fields are omitted. For global
commands, the fields are explicitly `integration_types:[0]` and `contexts:[0]`.
The Activity row is separate from the six chat-input names and must be included
in global inventory reconciliation. `SYN-D-BEFORE/AFTER` and
`SYN-G-BEFORE/AFTER` retain each complete scope inventory; `SYN-STRUCTURAL-DIFF`
records one changed definition, no changed IDs, no changes to other entries,
and no changed scope fields. `SYN-ID-MAP` records `/board` ID-to-same-ID in
each scope and identity mappings for the untouched entries.

## Isolated verdicts

### Compatible edit: preserve ID and overwrites

**Verdict: blocked until the write-control, disablement, rollout and enablement
gates below are evidenced.** The
structural difference is only `/board`'s description (`Def A` to compatible
`Def B`); its name, command type, options and authority shape remain compatible.
`SYN-ID-MAP` maps `ID-D-BOARD` to itself and `ID-G-BOARD` to itself. The
targeted in-place edit preserves those IDs, so the example does not trigger an
ID replacement. `SYN-PERM-COMPLETE` records the current and intended permission
state for the affected scopes, and `SYN-D-AFTER` / `SYN-G-AFTER` must show the
same IDs and expected definitions. The global readback must also retain
`integration_types:[0]`, `contexts:[0]`, the unrelated entry, and the Activity
entry point with handler `2`. Permission visibility does not prove effective
permission behavior.

These snapshots do not establish exclusive control of writes to the affected IDs
and names across all writers from preflight through readback and enablement.
Abort before writing if that control or the managed ID mapping cannot be
established. Keep affected IDs disabled during changes and while state is
uncertain; after an uncertain write, read back the affected command before retrying.
The example provides no evidence of that control or disablement, so it does not
authorize the edit or enablement.

For a permitted staged rollout, render guild and global payloads from the same
names, types, options and permission defaults, with the scope fields as above.
Apply first to a designated non-production development guild and honor `429`
`Retry-After` in each scope. Read back each scope against its own payload and pin
its allowed `(commandId, name)` map; guild readback checks the guild ID and shared
definition, and global readback checks the shared definition and both arrays.
Verify global command behavior in the non-production application using the same
global settings. Before enabling affected production IDs, complete production
readback, entry-point and guild permission checks. Any missing gate blocks
progress at that gate; absent enablement evidence keeps affected IDs disabled.

### Exploratory full-manifest diff and bulk replacement

**Verdict: STOP.** A hypothetical full-manifest comparison such as
`SYN-STRUCTURAL-DIFF` may expose changes, but cannot authorize a bulk overwrite.
The inventory contains `ID-D-UNRELATED` / `ID-G-UNRELATED` and the global
`ID-G-ACTIVITY` entry point. A replacement manifest assembled from only the six
Guildboard chat-input commands could omit either unrelated entry. The global
manifest could also omit or alter `PRIMARY_ENTRY_POINT` or its handler. The
structural diff and before snapshots identify the risk; they do not change the
ADR 0120 rule that scope-wide bulk `PUT` is prohibited. Only targeted changes
to affected IDs are allowed in either direction.

### Incompatible replacement with incomplete rollback evidence

**Verdict: blocked.** This separate hypothetical case changes the `/board`
definition incompatibly and proposes a new symbolic ID. Even if
`SYN-ROLLBACK-ARCHIVE` retains the old definition, it does not establish the
current and intended role, user and channel overwrites, inherited application
settings, affected guild inventory, or old-to-new ID restoration evidence.
`SYN-PERM-INCOMPLETE` explicitly leaves at least one affected guild or scope
uncovered. `SYN-ID-MAP` therefore cannot be approved for replacement. Archived
definitions are not overwrite evidence, and a deletion or rename can lose
command permissions. Do not replace, rename, or delete the ID while that
evidence is missing; do not infer that rollback can restore permissions.

### Missing handler readback

**Verdict: preservation UNPROVEN; activation blocked.** If the definition
readback exists but `SYN-G-AFTER` does not establish the global
`PRIMARY_ENTRY_POINT` definition and handler, no claim that the entry point was
preserved is supported. ADR 0120 requires handler `2` (`DISCORD_LAUNCH_ACTIVITY`)
and blocks activation if the entry point is absent, unknown, or handler `1`
(`APP_HANDLER`). A source snapshot or intended payload does not substitute for
the post-change readback.

## Evidence boundaries and open work

These synthetic tables cannot prove least-privilege installation, actual
interaction signature/provenance verification, effective Discord permissions,
overwrite behavior, command delivery, Activity launch, or any live behavior.
They do not establish the needed bot lookups under requested permission integer
`"0"`; the research record explicitly calls that a hypothesis. They also cannot
prove authorization enforcement, current membership evidence, or that clients
observe the same registration state. Those claims need the applicable reviewed
implementation and real-platform evidence; no live evidence is claimed here.

Issue #261 remains open for its schemas, versioning, and API contract work.
Issue #278 remains open. T8 acceptance and the documented native, independent
review, hosted CI, consumer, and real Discord gates remain open. This source-bound
reconciliation makes no new design decision and claims no implementation,
review, acceptance, or operational change.

## Focused documentation regression check

This offline check tests the compatible-edit verdict against the source text;
it does not establish that any operational evidence exists. Pass the document
path as its argument.

```python
import sys
from pathlib import Path

text = Path(sys.argv[1]).read_text()
case = text.split("### Compatible edit:", 1)[1].split("### Exploratory", 1)[0]
requirements = (
    "blocked until the write-control, disablement, rollout and enablement",
    "exclusive control of writes to the affected IDs\nand names across all writers from preflight through readback and enablement",
    "Abort before writing if that control or the managed ID mapping cannot be\nestablished",
    "Keep affected IDs disabled during changes and while state is\nuncertain",
    "designated non-production development guild",
    "Read back each scope against its own payload",
    "Verify global command behavior in the non-production application",
    "complete production\nreadback, entry-point and guild permission checks",
    "absent enablement evidence keeps affected IDs disabled",
)
assert all(item in case for item in requirements), "missing compatible-edit gate"
for item in requirements:
    assert not all(x in case.replace(item, "", 1) for x in requirements)
print("compatible-edit gates and missing-evidence mutations: PASS")
```
