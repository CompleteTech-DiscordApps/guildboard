"""Guard the proposed ADR's recovery and alerting acceptance contracts.

These checks cover documentation only; they do not exercise infrastructure.
"""
import unittest
from pathlib import Path

ADR = (Path(__file__).resolve().parents[2] / 'docs/adr/0302-observability-backup-and-recovery.md').read_text()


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

    def test_adr_index_contains_proposal_and_both_issues(self):
        index = (Path(__file__).resolve().parents[2] / 'docs/adr/README.md').read_text()
        row = next(line for line in index.splitlines() if line.startswith('| `0302` |'))
        for requirement in ('0302-observability-backup-and-recovery.md', 'Proposed', '/issues/358', '/issues/372'):
            self.assertIn(requirement, row)
        self.assertLess(index.index('| `0004` |'), index.index('| `0302` |'))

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


if __name__ == '__main__':
    unittest.main()
