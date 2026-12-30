# Provisional channel-default change rehearsal

This offline worksheet uses fictional guilds, channels, boards and people. It
rehearses an administrator changing a channel default while a participant has
an existing board open. It does not run product code or establish Discord,
browser, server or permission behavior. See the board guide's
[board runtime evidence](../board-user-guide.md#board-runtime-evidence),
[board management](../board-user-guide.md#manage-boards),
[permission recovery](../board-user-guide.md#permission-recovery), and
[manual verification handoff](../board-user-guide.md#manual-verification).

## Starting facts

Use fictional guild **Harbor Lantern**, channel **#workshop**, boards **Atlas**
and **Cedar**, administrator **Mira**, and participant **Ren**. Ren already has
Atlas open. Mira intends to change the default for #workshop from Atlas to
Cedar. The board guide and the accepted authorization decisions govern the
planned scope: setting a board default is a guild configuration action, and
the server remains authoritative for identity, access and mutations. ADR 0110
requires `configure` for `board.default.set`; ADR 0120 describes channel-default
selection as an explicit board action. These decisions do not establish that
an application or UI exists.

Keep three facts separate throughout the rehearsal:

1. **Default selection:** which board is recorded as the default for the
   verified guild and channel, if an authorized change is actually confirmed.
2. **Explicit board choice:** Atlas is the board Ren already selected and has
   open. Do not treat a changed channel default as proof that Ren's open view
   changed boards.
3. **Present access:** whether Mira or Ren currently has authorized access to
   a particular board, based on current, verified policy and readable state.
   A default selector alone grants no board read or write permission.

Do not assume redirects, a fallback order between a default and explicit
choice, or automatic permission changes. Where the future product's resolution
order is unknown, ask the responsible owner and stop before acting on an
assumption. An inaccessible, unknown or archived target must not be treated as
readable merely because it is named as a default.

## Decision branches

Each row is a separate fictional outcome. Read the organizer and participant
prompts as safe questions, not instructions to use an unverified control. The
restricted replacement, archived target, interrupted confirmation and
returning participant are separate branches.

| Scenario | Hypothetical outcome and safe questions | Guide claims and validating expertise |
| --- | --- | --- |
| RESTRICTED-REPLACEMENT | Cedar is the proposed replacement, but Mira's current `configure` authority or Ren's current read access to Cedar is restricted, stale or unknown. **Organizer:** “Can I verify current configuration authority and the exact guild, channel and target before I change anything?” **Participant:** “Can you confirm my present read access to Atlas and Cedar separately, without assuming this default grants access?” Stop if a required fact is unavailable; do not infer any permission change. | [manage-boards](../board-user-guide.md#manage-boards), [permission-recovery](../board-user-guide.md#permission-recovery); T1/T2 identity and policy, T5 board ownership, guide verification owner. |
| ARCHIVED-TARGET | Cedar is reported archived when Mira considers selecting it. The planned guide calls archiving reversible, but a default's behavior for an archived target is not established here. **Organizer:** “Is Cedar currently eligible and readable under the implemented policy, and what does the authoritative state say?” **Participant:** “Can I still read my already-open Atlas, and is Cedar actually available to me?” Do not guess archive restoration, fallback or redirect behavior. | [manage-boards](../board-user-guide.md#manage-boards), [permission-recovery](../board-user-guide.md#permission-recovery); T2 authorization, T5 lifecycle and visibility, guide verification owner. |
| INTERRUPTED-CONFIRMATION | Mira submits the change and confirmation is interrupted. The recorded default is unknown until authorized state reconciles it. **Organizer:** “Can I inspect the authorized channel-default state before retrying?” **Participant:** “Is Atlas still the board I explicitly opened, and can I verify current access before continuing?” Do not repeat the change or claim it failed or succeeded from a missing confirmation. | [manage-boards](../board-user-guide.md#manage-boards), [permission-recovery](../board-user-guide.md#permission-recovery); T5 durable outcome and T7 recovery feedback, with T2 authorization and guide verification owner. |
| RETURNING-PARTICIPANT | After the change is confirmed by authorized state, Ren returns to the Activity. The channel default may now name Cedar, while Ren's earlier explicit choice was Atlas. Which board a return opens, and whether Ren can read either one, remain separate unknowns. **Organizer:** “What does the authorized default show now, and what supported return behavior has been verified?” **Participant:** “Which board am I actually viewing, and can I verify current read access before drawing?” Do not assume a redirect, fallback priority or permission update. | [permission-recovery](../board-user-guide.md#permission-recovery), [join-and-draw](../board-user-guide.md#join-and-draw); T1/T2 identity and authorization, T5 board selection, T7 return/recovery feedback, guide verification owner. |

## Stop conditions and handoff

Stop when guild, channel, board identity, current authority, read access,
archive status or confirmation cannot be authoritatively established. The
maintainer-facing [board management claim](../board-user-guide.md#manage-boards)
remains planned; the [runtime evidence claim](../board-user-guide.md#board-runtime-evidence)
and [manual verification claim](../board-user-guide.md#manual-verification)
remain unresolved. The validating owners need a runnable candidate and
approved synthetic account and client matrix to establish real workflows.

The decision record [ADR 0110](../adr/0110-roles-permissions-onboarding.md)
defines the configuration capability and [ADR 0120](../adr/0120-api-and-bot.md)
defines the planned `/board select-default` command path. Their contracts do
not prove runtime controls or Discord behavior. T5 owns board lifecycle and
default implementation; T1/T2 own current identity and policy evidence; T7
owns participant recovery feedback. Maintainer & Documentation owns guide
validation and recording participant observations. No live Discord, server or
device was available for this exercise.

## Evidence blanks

Leave these fields blank until the named evidence is actually collected.

- Product revision: ______
- Discord/client evidence: ______
- Observed outcome: ______
- Feature owner review: ______
- Participant observation: ______

These blanks mark missing evidence, not a passing result. Local checks only
validate this worksheet's links, scenario coverage and evidence blanks.

## Local check

Run from the repository root:

```sh
python3 -B -m unittest discover -s tests/verification -p test_t13_channel_default_change.py -v
```

This focused unittest does not execute selection, access control, confirmation,
redirects, fallback behavior, a browser or Discord. Those checks remain with
T1/T2, T5, T7 and the independent guide verification owner under
[GB-T13.02.02.V1](../board-user-guide.md#manual-verification).
