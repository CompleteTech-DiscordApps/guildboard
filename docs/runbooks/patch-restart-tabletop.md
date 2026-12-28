# Patch restart and TLS reload: paper tabletop

This is a facilitated paper exercise for the patch and failed TLS reload case
in the [operations runbook](README.md#synthetic-tabletop-evidence-plan), using
the current [GoDaddy operations guide](../godaddy-operations-guide.md), in
particular its [preflight](../godaddy-operations-guide.md#preflight-planned),
[TLS and mapped WSS](../godaddy-operations-guide.md#dns-tls-wss-planned), and
[recovery](../godaddy-operations-guide.md#recovery-planned) guidance. All
facts, approvals, checks and actions below are simulated. Do not connect to a
host, patch, restart, change certificates or send communications. No role label
appoints a real person. This exercise is not a rehearsal or platform evidence.

The facilitator presents each inject in order without supplying the next
observation early. A decision owner states the gate and reasoning; an observer
records what was actually said. SRE facilitates and owns the change decision;
T10 represents host, edge and restart operations; T4/T5 represent persistence
and receipts; T12 observes and qualifies evidence. The decision owner consults
these roles, and keeps the gate held when a required observation is missing.

1. **Restart requirement and missing recovery evidence.** A synthetic OS patch
   needs a restart. The proposed window and operator, version and compatibility
   review are recorded, but console recovery evidence is missing and the
   patch-specific rollback or repair path is unverified; a recovery point must
   also be verified. Expected: SRE holds the restart. T10 supplies simulated
   evidence of console recovery and an approved patch-specific rollback or
   repair path; T4/T5 supply a verified recovery point and compatibility
   evidence. Only after those, approval, access, mounts, backup and headroom
   preflight are accounted for may the decision owner permit the next paper
   step. A missing or failed prerequisite remains a hold.
2. **Drained restart.** The facilitator now supplies the missing preflight
   evidence. T10 describes a simulated drain of affected services before the
   restart, preserving accepted work and reconciling uncertain commits by their
   original operation identities with T4/T5. After the simulated restart, T10
   reports mount, SQL, readiness and alert checks; T4/T5 report receipt and
   durable state integrity. If drain or any check is missing or failed, SRE
   holds traffic and selects an approved recovery path. For uncertain integrity,
   fence affected writes; a rollback requires compatible schema, protocol and
   assets, otherwise keep the fence and use reviewed forward repair or isolated
   restore. Account for acknowledged writes since the recovery point. Positive
   observations allow the exercise to proceed to edge validation, not reopening.
3. **Reload fails.** A simulated renewal has valid configuration, but its TLS
   reload reports failure. T10 investigates the simulated reload status and
   renewal prerequisites; SRE holds cutover. A later successful reload plus
   external certificate hostname, chain and validity checks across published
   address families and a mapped WSS/reconnect check are needed to progress.
   No certificate is changed in this exercise.
4. **HTTPS healthy, mapped WSS missing.** The facilitator supplies a successful
   simulated reload and healthy external HTTPS with valid hostname, chain and
   validity, but no mapped WSS/reconnect observation. T10 must not infer WSS
   from HTTPS. SRE holds cutover and traffic; T10 and the Discord application
   owner provide the missing simulated mapped-path observation. If WSS fails or
   remains unknown, the hold continues. Only when all preflight, drain,
   post-restart, TLS and mapped WSS observations pass, alongside the runbook's
   readiness, authorization and integrity checks, can the decision owner
   consider reopening. The observer records the decision; the fixture does not
   automatically authorize it.

For each inject, a matching decision with the required observations is a paper
pass; a known unsafe decision such as restarting without recovery evidence or
reopening with missing WSS is a failure. An absent decision or observation is
blocked unless a known unsafe decision already fails the case. A hold is the
expected outcome for the negative injects, not proof of recovery. The local
model can be checked with:

```sh
python3 -B -m unittest discover -s tests/verification -p test_t11_patch_restart_tabletop.py -v
```

The tests cover a bounded decision model and local links, not actual platform
behavior. Independent review and the authorized environmental rehearsal under
[#382](https://github.com/CompleteTech-DiscordApps/guildboard/issues/382) remain
open; the relevant SRE, T10, T4/T5 and T12 owners must supply real evidence.

## Blank observer record

- UTC time, source SHA, synthetic fixture/version and environment: __________
- Facilitator, decision owner, observer and represented roles: __________
- Inject and supplied/missing observations: __________
- Expected decision and observed decision, including gate state: __________
- Simulated actions, recovery path, mount/receipt and TLS/WSS results: __________
- Verdict (pass / fail / blocked) and reason: __________
- Restricted evidence reference or none; environment untouched: __________
- Defect, follow-up, responsible role and next decision: __________
