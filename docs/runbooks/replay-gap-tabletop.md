# Replay gap: offline operator tabletop

This synthetic exercise is for **GB-T11.03.01.T1 (#374)** and
**GB-T11.04.01.T1 (#381)**. It uses the accepted
[T5 persistence and recovery specification](../specifications/GB-T5-S1-persistence-recovery-contract.md#5-distinct-recovery-boundaries),
[T11 SRE operations specification](../specifications/GB-T11-S1-sre-operations-contract.md#independent-backup-and-restore-acceptance),
and the existing [byte inventory exercise](../verification/t11-backup-inventory.md).
The inventory exercise verifies expected file names, lengths and hashes for a
quiescent synthetic bundle. A complete byte inventory does not establish that
the replay positions inside those files form a verified, continuous chain.
This tabletop models declared ranges only; it reads no backup files and is not
a restore rehearsal or evidence of production behavior.

## Scenario and evidence

Use synthetic board `board-demo`, lineage `lineage-a`, generation `gen-a`, and
positions 100 through 110. The independent inventory lists every expected
bundle member and all its byte checks pass. The replay evidence has two
different cuts:

| Candidate | Replay evidence after base position 100 | Checker outcome | Operator assessment |
| --- | --- | --- | --- |
| Earlier cut at 106 | Verified `101–103` (`chunk-a`) and verified `104–106` (`chunk-b`), both `gen-a` | No gaps, contradictions, unverifiable ranges, generation changes or repeated coverage | This is the last trustworthy position in the example. It is eligible only for this synthetic lineage and scope; the byte inventory alone did not make it eligible. |
| Later point at 110 | Verified `101–106` (`chunk-a`), then unverified `107–110` (`chunk-later`), `gen-a` | `gaps=[(107, 110)]`; `unverifiable=[(107, 110)]`; other findings empty | The later point is not verified. Its presence in a complete inventory does not fill the replay gap. Do not advance the trusted position to 110. |

The second checker result reports gaps because unverified bytes contribute no
verified coverage. Treat `unverifiable` as an additional reason to hold, not as
a second distinct loss range. Position ranges are inclusive, and the checker
examines `(base, target]` without opening files or enumerating each position.

## Walkthrough

1. **Keep the destination isolated.** The recovery lead asks the independent
   observer to confirm target identity, actual read/write isolation, scoped
   recovery access, no production routing, and a synthetic target marker with
   unchanged independent guard markers before anyone opens artifacts or writes.
   A missing or failed check means no artifact reads and zero destination
   writes. Keep serving and client routes closed throughout this tabletop.
2. **Preserve independent evidence.** The observer retains the inventory result,
   ordered attempt records, generation and lineage, declared cut and replay
   ranges, verification status, and the independent source for each observation.
   Record the UTC timeline and hashes or protected evidence references. Keep
   source bytes and sensitive identifiers out of the handoff. Do not rewrite an
   interrupted attempt as successful; it stays incomplete until independently
   revalidated.
3. **Name the last trustworthy position.** T5/data verifies that the chosen
   generation belongs to the affected lineage and that its required replay
   range is complete and integrity checked. In this example that ends at 106.
   T11/SRE records that 110 is unverified. If the generation, lineage, cut,
   asset references, or replay evidence cannot be independently bound, the
   position is unknown and the destination remains isolated.
4. **Escalate possible acknowledged loss.** T4/T5 compares the independent
   pre-fault acknowledgment inventory with recovered evidence by durable
   position and full operation identity. T12/QE independently checks the
   comparison and coverage. A known acknowledged operation missing at or before
   the selected cut, contradictory identities, or a known loss outside an
   owner-approved boundary is an integrity failure: preserve evidence and
   escalate immediately through the authorized incident route. If coverage is
   incomplete and absence cannot be established, record the outcome as unknown;
   do not claim either no loss or confirmed loss. No recovery objective or
   allowed-loss boundary is set by this exercise.
5. **Arrange a new independent rehearsal.** SRE requests the missing inputs
   from the designated operational owner, T5/data, T10/platform, T9/security
   and T12/QE: a supported candidate, approved isolated scope and stop
   conditions, recovery assets and keys, the coherent cut and replay evidence,
   and independent observers for isolation, integrity and convergence. An
   independent rehearsal observer records exact candidate and cut, actual
   observations, failures, cleanup and pending checks. The offline example
   cannot substitute for that rehearsal.

## Responsibilities and redacted handoff

- **Incident lead / SRE:** keeps the hold, maintains the timeline, assigns
  actions and communicates only through an approved route.
- **T5 / data:** binds SQL/log cut, lineage, replay and asset evidence; reports
  missing or contradictory positions.
- **T10 / platform:** supplies authorized target-isolation observations for an
  approved rehearsal; makes no host changes under this tabletop.
- **T9 / security:** controls restricted evidence and handles suspected
  disclosure or integrity incidents through the private security route.
- **T12 / QE and independent observer:** checks evidence provenance, reruns the
  synthetic example, and records observed versus expected outcomes.
- **Communications owner:** drafts a redacted update for approval; no real
  message is sent as part of this exercise.

Use only these redacted handoff fields: UTC timeline reference; stable issue ID;
synthetic scope alias; candidate/generation and lineage aliases; base and target
positions; verified, unverified, gap, contradiction and generation-change
ranges; inventory-check result; evidence references and digests; isolation
preflight result and destination-write count; known/unknown loss classification;
decision and reason; next action, responsible role and due trigger; independent
observer and review status. Put credentials, keys, private paths, board content,
personal data and raw production identifiers only in an authorized restricted
system, never in this report.

## Conditions that prevent reopening

Keep the destination isolated and the reopening decision held if any required
proof is absent, stale, contradictory or outside the selected generation or
lineage; replay has a gap or unverified range; inventory bytes fail; a key,
required asset or audit proof is missing; destination isolation or a guard
check fails; known acknowledged loss is unresolved; acknowledgment coverage is
incomplete; deletion, revocation or current-authority evidence is missing; or
the independent rehearsal and authorized decision are pending. A passing byte
inventory, a passing synthetic checker example, a paper decision, or elapsed
time does not clear these holds. Reopening requires the accepted T5/T11/T9
evidence, authorized owners and a separate independently observed rehearsal;
this runbook authorizes no recovery objective, production command or cutover.

Run the documented examples and the targeted check with:

```sh
python3 -B -m unittest discover -s tests/verification -p test_replay_gap_tabletop.py -v
```

Evidence level: synthetic interval-model and document-link checks only. Real
backup, database, asset, key, host, Discord, client-routing, operational-owner
and independent rehearsal evidence remains open under #374, #375, #381 and
#382.
