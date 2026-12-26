# Offline restore inventory comparison

For [#377](https://github.com/CompleteTech-DiscordApps/guildboard/issues/377),
`scripts/verification/t11_restore_observations.py` compares caller-supplied,
independent synthetic pre-fault acknowledgment and recovered inventories. It
implements the comparison in the [T11 operations contract](../specifications/GB-T11-S1-sre-operations-contract.md#independent-backup-and-restore-acceptance);
it does not select a backup, verify artifacts or restore a system.

Call `compare(scope, high_water, cut, bound, acknowledgments, recovered)` with a
three-string `(guild, board, lineage)` scope, a nonnegative pre-fault durable
high-water position, a selected cut no later than the high-water mark (or
`None`), and a nonnegative approved positional distance (or `None`). Each
`Inventory(guild, board, covered_through, rows)` declares its source board,
inclusive complete prefix from zero for the trial lineage, and a tuple of
`Row(guild, board, lineage, actor, operation, position)` verified observations.
The caller is responsible for the independence, verification, provenance and
lineage of both inventories and their coverage claims. A board mismatch removes
all evidence from that source; foreign rows are ignored. Coverage can be
incomplete even when a verified row above the watermark establishes presence.
Duplicate identical rows are deduplicated.

The immutable result contains sorted `present`, `missing`, and `unresolved`
acknowledgment rows, separate coverage `gaps`, all rows involved in
`contradictions`, and a `loss` classification. A position bound to multiple
identities or an identity bound to multiple positions is contradictory across
either source, as is any scoped row above the trusted pre-fault high-water
mark; disputed rows cannot establish presence or absence. A missing
row requires recovered coverage through its position. Known undisputed losses
remain in `missing` despite unrelated coverage gaps. `loss` gives priority to
contradiction, then known loss at or before the cut, then post-cut loss beyond
the supplied bound; otherwise missing inputs or gaps produce `unknown`, and a
complete comparison produces `within_bound` or `none`. Known losses remain
available even when another classification takes priority. This is a fixture
classification, not an operational acceptance decision or an RPO measurement.
Malformed inputs raise `ValueError`; no external state is modified.

Run from the repository root:

```sh
python3 -B -m unittest discover -s tests/verification -p test_t11_restore_observations.py -v
```

SRE and T5 must supply verified independent inventories and an approved trial
boundary. Backup tooling, authenticated coverage, actual isolated restoration,
canary timing, board hashes, credential recovery, RPO/RTO certification and
platform acceptance remain with the runtime jobs. The local fixture proves none
of those. Independent SRE and consumer review, maintainer coordination, hosted
checks, and real Discord, database and GoDaddy verification remain open.
