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


if __name__ == '__main__':
    unittest.main()
