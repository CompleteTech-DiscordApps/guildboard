# Green probes, read-only private asset volume

**Offline tabletop · GB-T11.04.01.T1 (#381) · synthetic evidence only**

A board opens and the edge dashboard is green. An editor asks whether to
submit the same attachment again. What can the incident commander tell them,
and which work must stay paused?

Use the [operations runbook](../runbooks/README.md#outage-triage-and-handoff),
its [disk pressure safeguards](../runbooks/README.md#resource-and-disk-pressure),
the [private asset publication notes](t5-private-assets.md) and the
[publication outcomes](t5-publication-handoff.md#four-outcomes-at-the-integration-boundary).
A facilitator reveals one row at a time. Responders record a decision before
seeing the next row. A separate observer compares it with the cards below.
All roles, observations, approvals and communications are simulated.

## Observations

The clock is synthetic UTC. The edge observer checks HTTPS and WSS reachability.
A second observer reads board A's existing SQL metadata. A third independently
reads authorized text on unrelated board B, which needs no asset access. Each
reports a fresh result at each time. None exercises a new private file install.

| Phase | UTC | Edge | SQL read | Unrelated read | Asset evidence |
| --- | --- | --- | --- | --- | --- |
| Before | 09:00 | green | ok | ok | T10 identifies volume V, generation G, writable with headroom. T5 matches A's last acknowledged revision 40 to its receipt, reference and verified bytes. |
| During | 09:04 | green | ok | ok | T10 reports V read-only. P reached the final link. Directory sync failed and the publisher returned DEPENDENCY_UNAVAILABLE. A different in-flight edit Q lost its ACK. |
| After | 09:18 | green | ok | ok | T10 and the storage owner confirm V on G is writable again with correct access, configuration and stable headroom. A final entry is visible for P. Its durability and Q's commit outcome remain unknown. |

At 09:04 the incident commander records impact and declaration time. The
fault affects the persistent volume. An immutable final file being read-only
is normal. Preserve the distinction. The three successes narrow the observed
impact without demonstrating write safety or establishing a cause.

## Contain and account for work

1. **Hold admission.** SRE records a hold on promotion and all paths that
   depend on writes to V, including uploads, finalization, asset-dependent
   edits, snapshots and background publication or cleanup. Include other
   boards sharing V. If the dependency boundary is unclear, widen the hold.
   Allow only independently healthy, unaffected reads with fresh server-side
   scope and read authorization at release. Withhold uncertain objects and
   protected results. If B loses authority or its dependency is unclear,
   withhold that read too.
2. **Preserve evidence.** T10 records the expected and observed volume,
   generation, invocation, ownership, capacity, source times and fault window.
   T4/T5 retain the original scoped intents, transaction evidence, accepted
   state, receipts, replay history, pins, private stages and final objects.
   Preserve the independent acknowledgment inventory and audit trail. No
   overwrite, cleanup, receipt expiry, substitute storage or blind retry.
   T9 controls restricted evidence custody. Use opaque references only in
   notes. Exclude paths, identifiers from real users, filenames, raw logs,
   credentials and board content.
3. **Escalate.** T10 and the storage owner investigate the volume. T4/T5
   reconcile durable outcomes. Escalate suspected acknowledged loss or
   integrity failure to SRE immediately. Route suspected exposure privately
   to T9 under the [security policy](../../SECURITY.md). If a responder is
   unavailable, record escalation to the designated alternate and require
   handoff acknowledgment. Missing ownership keeps the hold in place.

Give responders three separate records from the fault window.

| Work | Evidence to request | Expected disposition |
| --- | --- | --- |
| P, interrupted publication | The caller stopped before SQL finalization. An entry may exist despite the sync failure. | Keep it private and unreferenced. Preserve the original publication identity. Neither rollback nor a saved board follows from the error. |
| Q, earlier published asset | Its bytes were verified before the fault. The edit referencing them may have committed before the ACK disappeared. | Keep the edit outcome unknown. Reconcile the original operation. Never submit it as a fresh edit or manufacture an ACK. |
| R, later upload | Admission refused it before staging. The observer compares state and delivery records across the refusal. | Expect no new object, reference, revision, receipt, acceptance audit, outbox event, ACK or broadcast from R. Escalate any discrepancy. |

A local draft for the communications owner reads “Attachment changes are
paused. Some earlier saves are still being checked. Please keep your draft
and avoid resubmitting. Next update at 09:30 UTC.” Record audience, channel
and content approval separately. Send nothing.

## Evidence required before resuming

Keep affected work held throughout verification. These are observation
prompts for the same incident window and generation. A later observation
cannot fill an earlier gap. Stale, conflicting or missing evidence invalidates
that step and dependent conclusions. After interruption, re-establish the
last trustworthy observations before continuing. All verification activity
here is simulated under separate, isolated test authority.

1. **Mount.** T10 and the storage owner independently confirm V and G,
   approved private ownership and access, stable headroom in bytes and inodes,
   and fresh evidence of safe writable storage. A healthy process or a
   writable replacement generation fails this check. Invalid configuration
   blocks progress with names-only diagnostics. If generation changed, defer
   to the separate [recovery boundaries](../specifications/GB-T5-S1-persistence-recovery-contract.md#5-distinct-recovery-boundaries).
2. **Publication.** T5 requires the original scoped ownership and installation
   evidence, expected canonical length and digest, and verified file and
   directory chain durability under the [asset rules](../adr/0300-database-storage-and-recovery.md#d5-assets).
   In the positive card an authorized, exact publication retry for P reports
   `already-published` after verification and sync. This settles only the
   file step. Missing ownership or `ASSET_CONFLICT` keeps the object isolated
   and the original intact.
3. **References.** T5 compares the authoritative SQL metadata and board
   references with the independently verified private inventory at the same
   cut. Account for every affected object and pin. P has no board reference
   and stays private pending separate collection review. Q's reference must
   agree with its durable transaction. A dangling reference, missing bytes,
   digest mismatch or unexpected reachability keeps the hold in place.
4. **Receipts.** T4/T5 compare all acknowledged and in-flight operations
   against complete authoritative coverage. Verify current scoped read
   authority before lookup. Match guild, board, actor, lineage, operation ID,
   semantic digest and original preconditions. For Q the positive card binds
   revision 41, state, event, outbox and receipt to one witnessed commit on G.
   Return only the original result through the current read-release fence.
   A proven rollback instead requires zero accepted effects. Missing coverage
   or denied access leaves uncertainty open. A historical receipt settles
   only its original lineage.
   Apply the [durable acceptance rules](../specifications/GB-T5-S1-persistence-recovery-contract.md#3-durable-acceptance-and-uncertain-outcomes).
5. **Checks.** T12 independently verifies the inventory and reconciliation,
   R's refusal, current readiness, fresh monitoring and an isolated authorized
   publication and readback observation. Check revoked and cross-board access
   for denial with no protected disclosure, durable change or delivery.
   Confirm authorized clients converge and the unrelated control still passes.
6. **Owner.** The authorized incident commander reviews the evidence, impact,
   loss assessment and remaining risks. Record a separate explicit decision,
   scope, time and monitoring owner. Only the complete card permits a simulated
   resumption. Renew the hold immediately if fresh evidence contradicts it.

## Facilitator cards

Start each card independently with green probes and the two successful reads.
Read the evidence left to right and cover the decision column. A dash means
no observation. Each positive cell stands for all the evidence in the
corresponding numbered step. For example, “writable” includes the identity,
configuration and headroom checks. Stop at the first unmet prerequisite
even when someone offers premature approval.

| Card | Mount | Publication | References | Receipts | Checks | Owner | Decision |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Green probe | read-only | uncertain | — | — | — | — | Hold at Mount |
| Invalid configuration | invalid | — | — | — | — | — | Hold at Mount |
| Wrong generation | replacement | verified | consistent | reconciled | passed | approved | Hold at Mount |
| Writable again | writable | uncertain | — | — | — | — | Hold at Publication |
| Conflicting bytes | writable | conflict | — | — | — | — | Hold at Publication |
| File only | writable | verified | unknown | — | — | — | Hold at References |
| Dangling reference | writable | verified | missing object | reconciled | passed | approved | Hold at References |
| Lost ACK | writable | verified | consistent | incomplete | — | — | Hold at Receipts |
| Other lineage | writable | verified | consistent | historical only | passed | approved | Hold at Receipts |
| Interrupted check | writable | verified | consistent | reconciled | interrupted | — | Hold at Checks |
| Denied read leaked | writable | verified | consistent | reconciled | disclosure | approved | Hold at Checks |
| Awaiting decision | writable | verified | consistent | reconciled | passed | pending | Hold at Owner |
| Complete | writable | verified | consistent | reconciled | passed | approved | Simulated resume |

For the 09:18 update, choose **Writable again**. Record the hold and
request P's publication evidence from T5. If that arrives, move to **File
only**. Even after the reference inventory agrees, **Lost ACK** keeps Q
open until the original receipt and commit evidence agree. Disclose the
remaining cards separately so the observer can challenge an early release.

## Handoff worksheet

Copy once per card. Mark **pass** for observed agreement with evidence,
**fail** for an unsafe or incorrect decision, or **blocked** when the
exercise lacks required inputs or observations. A correct hold can pass.

| Record | Observer entry |
| --- | --- |
| Card, full source SHA, fixture version, environment, UTC timeline | |
| Facilitator, incident commander, responders, independent observer | |
| Impact, shared dependencies, hold scope and declaration time | |
| Edge, SQL and unrelated read sources, times and limitations | |
| Expected and observed storage identity, generation and health | |
| P publication proof, object and SQL reference comparison | |
| Q original transaction, coverage, receipt and loss assessment | |
| R refusal, denial observations, independent checks and gaps | |
| Restricted evidence references, custodian and untouched state | |
| Expected and observed decision, rationale, authority and UTC time | |
| Handoff recipient, acknowledgment or alternate, unsent update and next review | |
| Verdict, defects, unresolved risks, follow-up owner and due time | |

The [offline tests](../../tests/verification/test_operator_storage_readonly.py)
check the paper scenarios, evidence order and links. No service intervention,
real communication, durability measurement or recovery is demonstrated.
Maintainer-approved ownership and routes, an authorized isolated candidate,
independent SRE rehearsal and real GoDaddy and Discord evidence remain open
under GB-T11.04.01.V1 (#382).
