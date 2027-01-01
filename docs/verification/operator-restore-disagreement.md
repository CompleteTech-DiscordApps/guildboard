# Operator tabletop: restore inventory disagreement

This synthetic tabletop is for operators reviewing two isolated rehearsal
inventories produced from identical backup bytes. Treat each inventory as a
separate observation: compare it independently with the same pre-fault
acknowledgment evidence. Never compare one rehearsal only with the other, or
let matching bytes stand in for matching restored rows.

The fixture uses the existing [`t11_restore_observations` inputs and comparison](t11-restore-observations.md)
and follows the [offline recovery drill](t11-recovery-drill.md) and the
[GB-T11.S1 SRE operations contract](../specifications/GB-T11-S1-sre-operations-contract.md#independent-backup-and-restore-acceptance).
All identifiers and inventories below are synthetic. The examples execute no
restore, database, service, or live platform commands.

## Fixed evidence and method

Both rehearsals start with the same synthetic bundle and byte inventory. For
the row comparison, the pre-fault acknowledgment inventory is fixed at scope
`(guild-demo, board-demo, lineage-demo)`, high-water position 9, with
`op-7` at 7, `op-8` at 8, and `op-9` at 9. The illustrative cut is 7 and the
illustrative positional bound is 2. These values are exercise inputs, not
approved production limits.

For each rehearsal, record its own covered-through position and recovered rows,
then call `compare(scope, 9, 7, 2, acknowledgments, recovered)` with that same
acknowledgment inventory. Preserve the original bytes, both raw inventories,
their provenance, and the comparison outputs before any retry, repair, or
additional interpretation. Identical artifact digests establish only that the
checked bytes match their expected inventory; they do not resolve row
disagreement or prove recovery correctness.

## Worked tabletop

| Example | Rehearsal A: independent comparison to pre-fault evidence | Rehearsal B: independent comparison to pre-fault evidence | Operator disposition |
| --- | --- | --- | --- |
| Incomplete coverage | Recovered through 8 with `op-7`, `op-8`: `op-7` and `op-8` present; `op-9` unresolved; coverage gap; `loss=unknown`. | Recovered through 9 with all three rows: all present; no gaps or contradictions; `loss=none`. | Coverage is incomplete in A. Preserve both packets and keep the candidate isolated; do not call `op-9` lost from A's incomplete prefix. Ask the evidence owner to establish coverage and request independent review before deciding whether to repeat verification. |
| Established loss | Recovered through 9 with `op-8`, `op-9`: `op-7` missing under complete coverage; `loss=at_or_before_cut`. | Recovered through 9 with all three rows: all present; `loss=none`. | A establishes a missing acknowledged operation at or before the declared cut. Preserve evidence, maintain isolation, escalate to SRE and T5, and request independent review. Repeat verification only against a newly identified candidate and retained evidence; do not overwrite either observation. |
| Conflicting positions | Recovered through 9 with `op-7@7`, `op-8@8`, `op-9@9`: complete, no contradictions, `loss=none`. | Recovered through 9 with `op-7@7`, `op-8@9`, `op-9@9`: conflicting identity/position claims; `loss=contradictory`. | The conflict takes precedence over a loss verdict. Preserve the original evidence and candidate, keep service isolated, and ask an independent reviewer to resolve source, lineage, and position provenance before any repeat verification. |
| Agreement control: shared omission | Recovered through 9 with `op-8`, `op-9`: `op-7` missing under complete coverage; `loss=at_or_before_cut`. | Recovered through 9 with the same `op-8`, `op-9`: `op-7` missing under complete coverage; `loss=at_or_before_cut`. | Agreement between runs does not excuse the omission. Preserve both records and the pre-fault evidence, keep service isolated, and escalate the established loss for independent review. |

## Decision and handoff

Keep the restored service isolated whenever coverage is incomplete, a loss is
established, positions conflict, or evidence provenance is unresolved. Record
the exact candidate and cut, byte inventory result, both independent
comparisons, missing/unresolved/contradictory rows, and the responsible owner.
Do not repair or discard source evidence in place. Request independent SRE/T5
review of the preserved packet. After an owner resolves the cause, repeat
verification in a fresh isolated rehearsal with newly recorded evidence and
compare each run to the same independently established pre-fault evidence.
Release remains a separate authorized decision under the linked contract.

## Evidence and limits

The focused Python fixture exercises these worked examples against expected
outcomes declared independently of the comparison results. It proves only the
local classification of synthetic inputs. Identical bytes, caller-supplied
coverage, actual restore behavior, provenance, service isolation, and any
production recovery claim remain unproven. Independent review, hosted CI,
authorized operational rehearsal, and real database, Discord, and GoDaddy
verification remain pending with the relevant owners.
