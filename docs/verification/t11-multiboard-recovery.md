# Offline multi-board recovery comparison

For [GB-T11.03.03, restore inventory comparison (#377)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/377), this synthetic exercise calls the existing `t11_restore_observations.compare` once for each `(guild, board, lineage)` scope. It does not combine source inventories before comparison. Both guilds deliberately reuse board label `board`, actor `actor`, operation `op`, and position `6`; the second guild also has an earlier lineage with the same actor, operation, and position. Guild and lineage remain part of the row identity.

Run from the repository root:

```sh
python3 -B -m unittest discover -s tests/verification -p test_t11_multiboard_recovery.py -v
```

Each current lineage has one independently declared acknowledgment at position 6, with `high_water=6`, `cut=4`, and illustrative `bound=2`.

| Comparison | Present | Missing | Unresolved | Gaps | Classification |
| --- | --- | --- | --- | --- | --- |
| Guild A, current lineage, recovered row present | `(guild-a, board, current, actor, op, 6)` | `()` | `()` | `()` | `none` |
| Guild B, current lineage, recovered row absent with coverage through 6 | `()` | `(guild-b, board, current, actor, op, 6)` | `()` | `()` | `within_bound` |
| Guild B current lineage against only the earlier-lineage row | `()` | `(guild-b, board, current, actor, op, 6)` | `()` | `()` | `within_bound` |
| Guild B with acknowledgment coverage only through 5 and a foreign Guild A recovered inventory through 3 | `()` | `()` | `(guild-b, board, current, actor, op, 6)` | `acknowledgments: incomplete coverage`; `recovered: foreign source`; `recovered: absence not established for acknowledged rows` | `unknown` |

The first two rows demonstrate a complete restore for Guild A alongside an acknowledged post-cut loss for Guild B. A pooled presence count sees Guild A's `(actor, op, 6)` and can falsely treat the identically labeled Guild B row as present. Keeping the comparisons scoped preserves the Guild B loss. The earlier-lineage row also cannot establish presence in the current lineage. In the final case the foreign source is rejected, and the short acknowledgment prefix and absent recovered evidence leave the Guild B row unresolved rather than missing.

This is a fixture classification with caller-declared inventories and coverage, not a restore, backup-selection procedure, or real RPO claim. It uses synthetic labels only. SRE and T5 still need verified independent inventories and an authorized isolated restore; live database, Discord, GoDaddy, hosted CI, and independent review evidence remain open.
