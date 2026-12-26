"""Regression checks for ADR 0301's consumer obligations, not runtime proof."""
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
ADR = (ROOT / 'docs/adr/0301-limits-retention-and-audit.md').read_text()


class Adr0301HandoffTest(unittest.TestCase):
    def requires(self, *phrases):
        for phrase in phrases:
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, ADR)

    def test_index_lists_both_proposed_adrs_and_their_issues_in_order(self):
        index = (ROOT / 'docs/adr/README.md').read_text()
        rows = [line for line in index.split('## ADR index', 1)[1].splitlines() if line.startswith('| `')]
        numbers = [int(row.split('`')[1]) for row in rows]
        self.assertEqual(numbers, sorted(set(numbers)))
        entries = dict(zip(numbers, rows))
        for number, path, issues in (
            (301, '0301-limits-retention-and-audit.md', (301, 308)),
            (400, '0400-activity-interface.md', (228, 229)),
        ):
            with self.subTest(adr=path):
                self.assertIn(number, entries)
                row = entries[number]
                for part in (f']({path})', '| Proposed |', *(f'/issues/{issue})' for issue in issues)):
                    self.assertIn(part, row)

    def test_rate_scope_and_multi_guild_estimate_in_handoff(self):
        self.requires('30 operations per second per user per guild, burst 60',
                      '1.875 MiB per second per user per guild',
                      'Two guild buckets permit 60 commands per second and 3.75 MiB per second')
        handoff = (ROOT / 'docs/workstreams/T9.md').read_text()
        self.assertIn('30 operations per second per user per guild with burst 60', handoff)

    def test_marker_transitions_are_independently_replayable(self):
        self.requires('Each accepted delete or authorized restore has its own durable transition ID',
                      '`set-fence` for delete or `lift-fence` for authorized restore',
                      'A purge job ID is optional and is not the transition identity',
                      'Replay from the independent store must work without the source database',
                      'Replay delete, authorized restore and re-delete from an older backup with the source database unavailable')

    def test_retention_uses_verified_age_bounds(self):
        self.requires('fresh, verified clock-error bound from an independent time source',
                      'earliest possible current time minus the latest possible trigger time',
                      'latest possible current time minus the earliest possible trigger time',
                      'Do not use uncertain backup age to remove it from marker coverage',
                      'Retention activation waits for approval and verification of this time policy')
        failure = next(line for line in ADR.splitlines() if line.startswith('| Trusted time '))
        for phrase in ('missing, stale or outside the approved bound', 'backup pruning',
                       'log expiry', 'marker removal', 'audit segment expiry'):
            self.assertIn(phrase, failure)
        acceptance = next(line for line in ADR.splitlines() if line.startswith('| T12 time bounds |'))
        for phrase in ('31-day forward clock jump', 'slow trigger clock', 'no early expiry'):
            self.assertIn(phrase, acceptance)

    def test_marker_publication_fences_source_loss(self):
        self.requires('Before the source transaction can commit',
                      'durably record an authenticated pending transition in the independent store',
                      'before acknowledging either transition or exposing a restore',
                      'Withhold success, including on retry',
                      'A later transition must wait for any earlier unresolved transition',
                      'a pending transition keeps recovery isolated',
                      'proof of commit or proof that the transaction cannot commit')
        acceptance = next(line for line in ADR.splitlines() if line.startswith('| T12 marker publication |'))
        for phrase in ('after local commit and before independent marker publication',
                       'no success acknowledgment', 'keep the older backup isolated',
                       'race exposure with a new pending deletion'):
            self.assertIn(phrase, acceptance)

    def test_duplicate_key_requires_handler_rollback_and_mysql_acceptance(self):
        self.requires('InnoDB rolls back the failed statement only',
                      'transaction handler must roll back the entire transaction',
                      'T5 bounded retry rules with the same operation identity',
                      'losing transaction leaving no board change, receipt, outbox entry or audit record')

    def test_marker_coverage_survives_source_expiry_and_late_backup(self):
        self.requires('restorable document checkpoint and in-flight restore',
                      'verified applied deletion cut', 'finalized after `live_complete`',
                      'through its exposure fence')
        self.assertNotIn('at least 35 days after `live_complete`', ADR)

    def test_audit_scope_outlives_purged_content(self):
        self.requires('Separate retained audit scope references from purgeable board and guild',
                      'minimally retained identifiers need privacy-policy coverage',
                      'Purge board and guild while preserving verifiable in-policy audit evidence')

    def test_disclosure_distinguishes_target_and_physical_retention(self):
        self.requires('ordinary target', 'physical removal can occur later',
                      'failed pruning or approved holds can extend physical retention',
                      'restore cutoff versus physical removal')
        self.assertNotIn('65-day worst case', ADR)

    def test_live_head_failure_stops_protected_transition(self):
        self.requires('| Daily manifest missed |', '| Live accepted head missing, stale or unavailable',
                      'Reject audit-required transitions before acceptance with no effect')

    def test_all_retained_segments_and_append_capacity(self):
        self.requires('every retained segment from independently trusted checkpoints through the live accepted head',
                      'continued audited appends beyond the current 4,096-record model ceiling',
                      'verification of all retained segments after expiry')

    def test_receipt_retry_precedes_new_write_quota(self):
        self.requires('separately bounded ingress path',
                      'After current read authorization and receipt lookup',
                      'only after receipt and lineage checks',
                      'lost-ACK identical retry with shared write counters unavailable')

    def test_element_count_decision_blocks_activation(self):
        self.requires('Activation is blocked until T3/T5 decide',
                      'separate bound for retained tombstones',
                      'deletion, undo, import and restore at the boundary')

    def test_writer_cannot_read_audit_history(self):
        self.requires('no table-wide audit-history `SELECT`',
                      'separate scoped, accountable verifier',
                      'runtime grants denying history reads')

    def test_old_guild_marker_does_not_apply_to_new_install(self):
        self.requires('Discord guild ID alone does not identify an installation',
                      'bind each guild deletion fence and restore marker to its recoverable installation lifecycle',
                      'fresh install in the same guild after expiry')


if __name__ == '__main__':
    unittest.main()
