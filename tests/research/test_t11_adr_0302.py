"""Guard the proposed ADR's recovery and alerting acceptance contracts.

These checks cover documentation only; they do not exercise infrastructure.
"""
import re
import unittest
from pathlib import Path

ADR_DIR = Path(__file__).resolve().parents[2] / 'docs/adr'
ADR = (ADR_DIR / '0302-observability-backup-and-recovery.md').read_text()
ADR_INDEX = (ADR_DIR / 'README.md').read_text()
T11_PROPOSAL = (ADR_DIR.parent / 'workstreams/T11.md').read_text().split(
    '### ADR 0302 observability, backup and recovery proposal', 1)[1]
T11_PROPOSAL = ' '.join(T11_PROPOSAL.split())


class ObservabilityRecoveryDecisionTests(unittest.TestCase):
    def test_replay_chain_is_published_before_cursor_and_requires_engine_cases(self):
        for requirement in ('fresh private staging directory', 'previously committed prefix',
                            'exclusive end positions', 'before advancing the durable cursor',
                            'repeated pulls of the same active file, rotation and interrupted retry'):
            self.assertIn(requirement, ADR)

    def test_assets_are_reconciled_at_each_cut(self):
        for requirement in ('every reachable immutable asset version at that exact cut',
                            'assets finalized before the base cut', 'verify every referenced version off-host'):
            self.assertIn(requirement, ADR)

    def test_interrupted_staging_is_protected(self):
        for requirement in ('encrypted at rest before any plaintext is written',
                            'quarantine or securely clean incomplete staging'):
            self.assertIn(requirement, ADR)

    def test_exposure_is_serialized_with_deletions(self):
        for requirement in ('exact restored projection', 'fence shared with deletion and revocation commits',
                            'enables routing while the fence is held'):
            self.assertIn(requirement, ADR)

    def test_configuration_is_scoped(self):
        for requirement in ('Invalid alert webhook or evaluator configuration disables that evaluator',
                            'invalid backup/encryption configuration stops the backup job',
                            'Neither alone prevents an otherwise valid service from serving'):
            self.assertIn(requirement, ADR)

    def test_downstream_loss_is_observed_independently(self):
        for requirement in ('independent expected journey observation counts with retained journal counts',
                            'unavailable evidence means unknown coverage',
                            'downstream journal drops after successful writes'):
            self.assertIn(requirement, ADR)

    def test_notification_survives_independent_failures(self):
        for requirement in ('probe evaluation and notification outside the monitored VPS failure domain',
                            'independent escalation route outside both the VPS and Discord',
                            'readiness is blocked'):
            self.assertIn(requirement, ADR)

    def test_webhook_adoption_requires_a_reviewed_url_secret_exception(self):
        alerts = ADR.split('5. **Alerts', 1)[1].split('6. **Deferred', 1)[0]
        for requirement in ('GB-T9.S1 B8', 'T10 Secrets', 'explicit exception',
                            'reviewed by T9 and T10', 'approved and merged',
                            'before loading the token', 'block sends and retries',
                            'retain pending transitions', 'independent escalation route'):
            self.assertIn(requirement, alerts)
        for requirement in ('webhook stays disabled', 'T9 and T10',
                            'exception', 'request-path redaction'):
            self.assertIn(requirement, T11_PROPOSAL)

    def test_webhook_drill_covers_denial_and_path_leaks(self):
        drills = ADR.split('### Required implementation and drill regressions', 1)[1]
        for requirement in ('missing, revoked or out-of-scope exception',
                            'zero token reads and zero outbound requests',
                            'synthetic path token', 'redirect', 'timeout', '429', '5xx',
                            'logs, traces, metrics and diagnostics', 'confirmed delivery'):
            self.assertIn(requirement, drills)

    def test_delivery_confirmation_is_separate_from_acknowledgment(self):
        for requirement in ('?wait=true', 'confirms the created message',
                            'ambiguous responses remain pending for retry',
                            'operator acknowledgment separately from delivery'):
            self.assertIn(requirement, ADR)


    def test_replay_endpoint_matches_asset_manifest_even_when_moved_back(self):
        for requirement in ('exactly matching the captured SQL/asset cut',
                            'a matching manifest for that exact endpoint or reject the cut'):
            self.assertIn(requirement, ADR)

    def test_recovery_role_can_decrypt_exact_chain_before_publication(self):
        for requirement in ('designated recovery role can read and decrypt the exact off-host artifact chain',
                            'missing or failed proof rejects the cut', 'before advancing the durable cursor'):
            self.assertIn(requirement, ADR)

    def test_drill_is_isolated_and_promotion_gates_precede_routing(self):
        self.assertIn('The drill remains isolated and never enables production routing', ADR)
        promotion = ADR[ADR.index('A separate serving promotion'):ADR.index('Failure or unavailable evidence at any gate')]
        for gate in ('passing isolated canaries', 'fencing the prior generation from writes',
                     'persisted receipt coverage together before serving'):
            self.assertLess(promotion.index(gate), promotion.index('enables routing'))

    def test_serving_requires_pass_for_this_candidate_and_cut(self):
        promotion = ADR.split('A separate serving promotion', 1)[1].split('enables routing', 1)[0]
        verdict = 'a passing restore verdict for the candidate and exact recovered cut'
        self.assertIn(verdict, promotion)
        self.assertIn(verdict, T11_PROPOSAL)
        self.assertIn('failed, undetermined, missing or mismatched verdict keeps the candidate isolated', promotion)
        cases = next(line for line in ADR.splitlines() if 'Record independent RPO' in line)
        for requirement in ('isolated canaries, hashes and exposure checks pass',
                            'delays that breach RTO', 'original corroborated commit breaches RPO',
                            'Both trials must fail', 'incomplete pre-fault acknowledgment inventory',
                            'verdict must be undetermined', 'a pass for a different candidate or cut',
                            'the serving route stays disabled in every case'):
            self.assertIn(requirement, cases)

    def test_promotion_retires_prior_generation_protected_delivery(self):
        promotion = ADR.split('A separate serving promotion', 1)[1].split('   - Measure RTO', 1)[0]
        retirement, _, routing = promotion.partition('enables routing')
        for requirement in ('fencing the prior generation from writes', 'protected egress',
                            'release into client transport', 'queued HTTP and WSS responses',
                            'asset and export streams', 'including proxy queues',
                            'preserve retirement across restarts and cutover retries',
                            'Missing, stale or unverifiable fence evidence suppresses protected delivery'):
            self.assertIn(requirement, retirement)
        self.assertIn('Failure or unavailable evidence at any gate keeps routing disabled', routing)
        for requirement in ('Keep the prior process running', 'established WebSocket',
                            'queued HTTP, WSS, asset and export output', 'after the fence',
                            'a revocation is ordered on the restored generation',
                            'withhold proof of prior-generation retirement'):
            self.assertIn(requirement, ADR)

    def test_scoped_coverage_cannot_be_proved_by_aggregate_counts(self):
        for requirement in ('same evaluated window, journey and cohort',
                            'missing, duplicate, late and retry observations',
                            'Aggregate component/outcome counts alone cannot establish scoped completeness',
                            'affected scopes remain unknown'):
            self.assertIn(requirement, ADR)

    def test_fatal_stderr_is_isolated_from_operational_journal(self):
        for requirement in ('raw stdout and stderr, including runtime fatal diagnostics',
                            'cannot reach the operational journal',
                            'synthetic secrets in fatal stderr through the configured capture path'):
            self.assertIn(requirement, ADR)

    def test_same_host_metrics_access_requires_authentication_and_logging(self):
        for requirement in ('Require collector authentication', 'successful and denied scrapes',
                            'Loopback alone is not authorization', 'denied same-host scrapes and access logs'):
            self.assertIn(requirement, ADR)

    def test_interrupted_backup_fallback_requires_eligible_lineage_and_cut(self):
        failure = next(line for line in ADR.splitlines() if line.startswith('| Failed/interrupted nightly dump'))
        for requirement in ('newest independently verified generation eligible for the affected lineage and pre-fault range',
                            'earlier eligible generation', 'blocks restore if none qualifies'):
            self.assertIn(requirement, failure)
        self.assertIn('reject a verified post-fault or foreign-lineage cut after a later interrupted job', ADR)

    def test_accepted_audit_tail_is_recoverable_after_source_vps_loss(self):
        for requirement in ('readable and independently recoverable outside the source VPS before the accepted head advances',
                            'verify the recovered records through the independently anchored accepted head',
                            'Keep routing disabled if any required audit records or proof are unavailable',
                            'simulate total VPS loss after a required audit record is accepted and anchored beyond the selected SQL cut'):
            self.assertIn(requirement, ADR)

    def test_restore_drill_times_client_readiness_and_original_canary_commit(self):
        for requirement in ('Measure RTO from incident declaration through verified service on approved isolated DNS/TLS and supported client paths',
                            'including operator waits', 'monotonic elapsed timing when available',
                            "fault time minus the latest corroborated pre-fault canary's original durable commit time",
                            'Compare the independent pre-fault acknowledgment inventory separately',
                            'a fast local restore with operator or client-path delays that breach RTO'):
            self.assertIn(requirement, ADR)

    def test_successful_metric_scrape_without_complete_window_evidence_is_unknown(self):
        for requirement in ('seal the snapshot and recorder `status()` together',
                            'Authenticate and bind the bounded evidence to the same closed window',
                            'account for every expected producer, update and scrape',
                            'rejected updates, reported missing observations or saturated accounting',
                            'affected rules remain unknown and cannot trigger or clear on that window',
                            'successful scrapes after rejected or missing updates'):
            self.assertIn(requirement, ADR)

    def test_journal_reads_require_scoped_access_and_accountability_before_collection(self):
        journal = ADR.split('1. **JSON operational logs', 1)[1].split('2. **Loopback-only', 1)[0]
        for requirement in ('Before enabling collection', 'approved least-privilege reader access',
                            'deny direct journal and file reads by collectors',
                            'Record bounded allowed and denied read events',
                            'fail closed if a permitted read cannot be logged'):
            self.assertIn(requirement, journal)
        handoff = next(line for line in ADR.splitlines() if line.startswith('| **T10 / Antigravity 4**'))
        self.assertIn('T9 approves the journal reader scope and access policy', handoff)
        self.assertIn('denied direct journal reads and logged reads on the approved path', ADR)


    def test_online_dump_cancels_pending_or_held_global_read_lock(self):
        source_lock = ADR.partition('*Source lock budget and privileges*:')[2].split('*Capture and replay scope*:', 1)[0]
        for requirement in ('`SELECT` on approved tables', 'global `FLUSH_TABLES`',
                            '`REPLICATION CLIENT` for `SHOW BINARY LOG STATUS`',
                            '`SESSION lock_wait_timeout`', 'independent monotonic watchdog',
                            '`KILL CONNECTION` through a separate control connection',
                            'verify the server-side session and pending or held locks are gone',
                            'preserve the cursor and defer retry', 'disable further online dumps'):
            self.assertIn(requirement, source_lock)
        self.assertNotIn('RELOAD', source_lock)
        proof = next(line for line in ADR.splitlines() if 'keep a long update running' in line)
        for requirement in ('MySQL 8.4.7 client and server', 'without `RELOAD`',
                            'complete nightly dump', 'matching coordinates',
                            'watchdog cancels the dump', 'same dump account'):
            self.assertIn(requirement, proof)
        self.assertLess(source_lock.index('Before starting the dump'), source_lock.index('cancel the identified dump session'))
        self.assertIn('an independent writer progresses without waiting for the long update to finish', ADR)
        self.assertIn('timeout after lock acquisition', ADR)

    def test_capture_and_replay_reject_unapproved_event_groups_and_accounts(self):
        capture = ADR.partition('*Capture and replay scope*:')[2].split('*5-minute incremental copy*:', 1)[0]
        for requirement in ('T5 and T9 must approve a dedicated Guildboard source instance',
                            'reviewed migration statements', 'full effects of every event group',
                            'including statement-logged DDL and implicit commits',
                            'Before any off-host transfer',
                            'accounts, grants, system-schema changes, unrelated SQL',
                            'including in the file prefix or suffix outside the replay interval',
                            'Reject the entire cut', 'never silently filter events or advance the cursor'):
            self.assertIn(requirement, capture)
        restore = ADR.split('4. **Automated restore', 1)[1].split('5. **Alerts', 1)[0]
        self.assertLess(restore.index('verify the capture and replay scope'), restore.index('import the nightly base dump'))
        self.assertIn('Compare target accounts and grants against the approved isolated baseline before and after import/replay', restore)
        self.assertIn('replay approved application rows and a migration across a rotation exactly once', ADR)
        self.assertIn('Include a mixed-scope transaction and an unrecognized event', ADR)

    def test_pruning_and_rotation_preserve_dependencies_of_retained_points(self):
        retention = ADR.partition('*Backup dependency retention*:')[2].split('*Recovery hypotheses*:', 1)[0]
        for requirement in ('each retained recovery point and approved hold',
                            'nightly base, exact binary log and asset versions',
                            'all decryption and authentication keys',
                            'Serialize pruning and key retirement with publication, holds and authorized restores',
                            'atomically publish and verify a complete replacement chain',
                            'withdraw them before deleting the dependency'):
            self.assertIn(requirement, retention)
        self.assertIn('Age out a nightly base while a newer point and an approved hold still need its artifacts and the old key version', ADR)
        self.assertIn('Test mandatory expiry with no replacement', ADR)

    def test_isolated_drill_requires_exact_cut_hashes_and_fenced_client_denials(self):
        capture = ADR.partition('*Exact-cut hash evidence*:')[2].split('*Private staging*:', 1)[0]
        self.assertIn('canonical hashes of every scoped board at that same consistent read cut', capture)
        self.assertIn('Verify inventory authenticity and completeness before publication', capture)
        self.assertIn('hashInventorySha256', ADR)
        restore = ADR.split('4. **Automated restore', 1)[1].split('5. **Alerts', 1)[0]
        self.assertLess(restore.index('recompute canonical database and scoped board hashes'),
                        restore.index('reconcile through the independent authoritative T9 deletion-marker source'))
        self.assertLess(restore.index('independently authenticated expected hashes for that exact cut'),
                        restore.index('activate the isolated route while the fence is held'))
        self.assertIn('Through supported HTTP, WSS and export paths', restore)
        self.assertIn('deleted or revoked board content, assets, exports and references stay inaccessible', restore)
        self.assertIn('including to previously authorized sessions', restore)
        self.assertIn('passing isolated canaries and the isolated hash and exposure checks', restore)
        self.assertIn('a mismatch on a non-canary board', ADR)
        self.assertIn('Race a later deletion or revocation with queued delivery', ADR)

    def test_failed_or_missing_jobs_open_investigations_before_staleness(self):
        contracts = ADR.split('### Runtime boundary and configuration contracts', 1)[1].split('### Failure behavior', 1)[0]
        for requirement in ('independently approved schedule of expected nightly and five-minute jobs',
                            'receipts bound to the expected job',
                            'any failed, interrupted or unverifiable attempt when observed',
                            'missing verification receipt at the approved finish deadline',
                            'Unavailable recovery points and stale recovery-point age are separate triggers'):
            self.assertIn(requirement, contracts)
        failure = next(line for line in ADR.splitlines() if line.startswith('| Failed/interrupted nightly dump'))
        self.assertIn('opens an investigation even while the previous cut is fresh', failure)
        self.assertIn('omit a scheduled job past its finish deadline', ADR)

    def test_backup_deadline_evaluation_survives_source_vps_loss(self):
        alerts = ADR.split('5. **Alerts', 1)[1].split('6. **Deferred', 1)[0]
        evaluator = next((line for line in alerts.splitlines() if 'backup evaluator' in line), '')
        for requirement in ('outside the source VPS failure domain', 'independently approved schedule',
                            'nightly and five-minute jobs', 'independently verified off-host receipts',
                            'approved finish deadline', 'independent of synthetic probe results',
                            'dispatch its notifications outside the source VPS'):
            self.assertIn(requirement, evaluator)
        self.assertNotIn('backup/verification job receipts', alerts)
        drill = next((line for line in ADR.splitlines() if 'power off the source VPS' in line), '')
        for requirement in ('preceding verified cut still fresh', 'before an expected job finishes',
                            'outage alert', 'separate missing-job investigation', 'approved finish deadline'):
            self.assertIn(requirement, drill)

    def test_shutdown_requires_bounded_metric_handoff_and_exposes_missing_window(self):
        shutdown = ADR.split('2. **Loopback-only', 1)[1].split('3. **Encrypted nightly', 1)[0]
        for requirement in ('one `flushMs` deadline',
                            'seal the final closed metric window with its authenticated coverage evidence',
                            'Before closing the listener and reporting metric flush success',
                            'authenticated collector acknowledgment of durable receipt for that exact snapshot and evidence',
                            'atomically commit both to a bounded, access-restricted encrypted spool',
                            'by the approved collection deadline', 'Abort outstanding work at the deadline',
                            'evaluator derives the expected window independently'):
            self.assertIn(requirement, shutdown)
        self.assertIn('Stop after sealing the final window but before the next scheduled scrape', ADR)
        self.assertIn('spool recovery after process exit', ADR)
        self.assertIn('make the spool unavailable or full', ADR)

    def test_restore_checks_actual_targets_and_rechecks_guards_after_work(self):
        restore = ADR.split('4. **Automated restore', 1)[1].split('5. **Alerts', 1)[0]
        preflight = restore.split('Select the newest', 1)[0]
        for requirement in ('actual SQL instance and resolved private-asset mount',
                            'positive isolation marker inside each authorized target',
                            'actual read and write isolation for both targets',
                            'independent source and production-equivalent guards',
                            'before opening any backup artifact or applying restore mutations',
                            'zero destination writes'):
            self.assertIn(requirement, preflight)
        post_import = restore.index('After import and replay')
        self.assertLess(restore.index('import the nightly base dump'), post_import)
        self.assertLess(post_import, restore.index('activate the isolated route'))
        guards = restore.index('again after isolated client verification')
        self.assertLess(restore.index('Through supported HTTP, WSS and export paths'), guards)
        self.assertLess(guards, restore.index('before declaring the drill passed or allowing serving promotion', guards))
        self.assertIn('misleading mount label', ADR)
        self.assertIn('change an independent guard during isolated client verification', ADR)

    def test_current_deletion_and_revocation_evidence_survives_source_loss(self):
        custody = ADR.partition('*Independent deletion and revocation custody.*')[2].split('*Backup dependency retention*:', 1)[0]
        for requirement in ('authoritative deletion markers and revocation evidence',
                            'recoverable outside the source VPS', 'independent of the restored generation',
                            'through the current authoritative high-water marks',
                            'before acknowledging a deletion or revocation as accepted',
                            'T5 and T9 must verify custody and acceptance ordering',
                            'a readiness requirement'):
            self.assertIn(requirement, custody)
        self.assertIn('a deletion and a revocation accepted after the last verified SQL cut', ADR)
        self.assertIn('all source disks unavailable', ADR)
        self.assertIn('omit either authority or supply stale or gapped evidence', ADR)
        self.assertIn('no incomplete attempt was acknowledged or recovered as accepted', ADR)

    def test_post_cut_board_policy_is_verified_before_restore_exposure(self):
        custody = ADR.partition('*Independent policy custody*:')[2].split('*Backup dependency retention*:', 1)[0]
        for requirement in ('current scoped read and write policy', 'outside the source VPS',
                            'independent of the restored generation', 'verified policy baseline',
                            'uninterrupted accepted policy changes', 'current authoritative policy high-water marks',
                            'before authoritative acceptance becomes observable'):
            self.assertIn(requirement, custody)

        restore = ADR.split('4. **Automated restore', 1)[1].split('5. **Alerts', 1)[0]
        isolated = restore.split('The drill remains isolated', 1)[1].split('activate the isolated route', 1)[0]
        promotion = restore.split('A separate serving promotion', 1)[1].split('enables routing', 1)[0]
        self.assertIn('same serialized exposure fence', isolated)
        self.assertIn('fence shared with deletion and revocation commits and scoped policy changes', promotion)
        for gate in (isolated, promotion):
            self.assertIn('reconcile and verify current scoped read and write policy', gate)
        self.assertIn('later policy changes are ordered against serving', restore)
        self.assertIn('Missing, stale, gapped, wrong-scope or mismatched policy evidence blocks both routes', restore)

        drill = next((line for line in ADR.splitlines() if 'post-cut lockdown' in line), '')
        for requirement in ('all source disks unavailable', 'grant still valid', 'verified audit tail',
                            'previously connected and reconnecting clients', 'no revision, receipt or broadcast',
                            'post-cut read restriction', 'withhold policy proof', 'both routes stay disabled'):
            self.assertIn(requirement, drill)
        self.assertIn('current scoped read and write policy', T11_PROPOSAL)

    def test_conflicting_accepted_identities_escalate_without_an_eligible_cut(self):
        restore = ADR.split('4. **Automated restore', 1)[1].split('5. **Alerts', 1)[0]
        evidence = next((line for line in restore.splitlines() if 'Independently of cut selection' in line), '')
        for requirement in ('independently verified acknowledgment and recovery evidence',
                            'without waiting for preflight or opening backup artifacts',
                            'full scoped T0 operation identity', 'each durable position identifies one operation',
                            'each operation identity resolves to one position', 'immediately escalate',
                            'even when no cut qualifies', 'keep the restore blocked'):
            self.assertIn(requirement, evidence)
        self.assertIn('verified conflicting accepted identities with no eligible cut', ADR)
        self.assertIn('one identity at two positions', ADR)

    def test_nginx_access_and_error_telemetry_follow_the_allowlist(self):
        journal = ADR.split('1. **JSON operational logs', 1)[1].split('2. **Loopback-only', 1)[0]
        for requirement in ('same GB-T11.S1 allowlist at the Nginx reverse proxy',
                            'access and error telemetry', 'raw request lines, paths, query strings',
                            'Disable raw Nginx diagnostics by default', 'separately restricted diagnostic sink',
                            'approved access and retention'):
            self.assertIn(requirement, journal)
        handoff = next(line for line in ADR.splitlines() if line.startswith('| **T10 / Antigravity 4**'))
        self.assertIn('enforce the same allowlist at the Nginx access and error sinks', handoff)
        for requirement in ('deployed Nginx configuration', 'synthetic sensitive paths and query strings',
                            'ordinary requests, proxy-generated errors and upstream failures'):
            self.assertIn(requirement, ADR)

    def test_coverage_incident_requires_consecutive_incomplete_windows(self):
        decision = ADR.split('5. **Alerts', 1)[1].split('6. **Deferred', 1)[0]
        self.assertIn('two consecutive incomplete five-minute windows', decision)
        self.assertIn('A complete window resets the incomplete streak for that scope', decision)
        self.assertIn('incomplete, complete, incomplete', ADR)
        self.assertIn('does not open a coverage incident', ADR)

    def test_coverage_incident_is_evaluated_and_dispatched_during_source_power_loss(self):
        alerts = ADR.split('5. **Alerts', 1)[1].split('6. **Deferred', 1)[0]
        coverage = next((line for line in alerts.splitlines() if 'coverage evaluator' in line), '')
        for requirement in ('authenticated, bounded window evidence', 'approved scope and exact window',
                            'outside the source VPS failure domain', 'independently approved schedule',
                            'expected five-minute windows', 'missing at the approved evidence deadline',
                            'coverage and notification state outside the source VPS',
                            'dispatch coverage notifications off-host',
                            'independently of the synthetic probe'):
            self.assertIn(requirement, coverage)

        drill = next((line for line in ADR.splitlines() if 'two full five-minute coverage windows' in line), '')
        for requirement in ('Power off the source VPS', 'no coverage evidence arrives', 'outage alert',
                            'separate telemetry coverage alert', 'deadline for the second window',
                            'without waiting for the VPS to return'):
            self.assertIn(requirement, drill)
        self.assertIn('Evaluate coverage and dispatch coverage alerts off-VPS', T11_PROPOSAL)

    def assert_adr_index_entries(self, index):
        rows = [line.split('|') for line in index.splitlines()
                if line.startswith(('| `0004` |', '| `0302` |', '| `0400` |'))]
        self.assertEqual([row[1].strip() for row in rows], ['`0004`', '`0302`', '`0400`'])
        for row, target in zip(rows[1:], ('0302-observability-backup-and-recovery.md', '0400-activity-interface.md')):
            with self.subTest(adr=target):
                self.assertRegex(row[2].strip(), rf'^\[[^\]]+\]\({re.escape(target)}\)$')
                self.assertTrue((ADR_DIR / target).is_file())
        for issue in ('/issues/358)', '/issues/372)'):
            self.assertIn(issue, rows[1][4])

    def test_adr_index_preserves_entries_across_status_changes(self):
        self.assert_adr_index_entries(ADR_INDEX)
        updated_index, count = re.subn(r'(?m)^(\| `(?:0302|0400)` \|[^|]+\|)[^|]+\|',
                                       r'\1 Accepted for implementation |', ADR_INDEX)
        self.assertEqual(count, 2)
        self.assert_adr_index_entries(updated_index)


if __name__ == '__main__':
    unittest.main()
