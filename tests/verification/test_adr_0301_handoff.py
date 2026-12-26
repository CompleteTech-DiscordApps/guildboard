"""Regression checks for ADR 0301's consumer obligations, not runtime proof."""
import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
ADR_DIR = ROOT / 'docs/adr'
ADR_ENTRIES = (
    (100, '0100-identity-membership-sessions.md', (35,)),
    (202, '0202-modes-and-presentation.md', (196, 197)),
    (300, '0300-database-storage-and-recovery.md', (144, 180, 187)),
    (301, '0301-limits-retention-and-audit.md', (301, 308)),
    (302, '0302-observability-backup-and-recovery.md', (358, 372)),
    (400, '0400-activity-interface.md', (228, 229)),
    (401, '0401-test-harness.md', (391,)),
    (402, '0402-deployment.md', (325,)),
)
LIFECYCLE_STATES = re.compile(r'\b(proposed|accepted|superseded|deprecated)\b', re.IGNORECASE)
ADR_SOURCES = {number: (ADR_DIR / path).read_text() for number, path, _ in ADR_ENTRIES}
ADR = ADR_SOURCES[301]
INDEX = (ADR_DIR / 'README.md').read_text()


class Adr0301HandoffTest(unittest.TestCase):
    def requires(self, *phrases):
        for phrase in phrases:
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, ADR)

    def assert_adr_index(self, index, sources):
        self.assertNotRegex(index, r'(?m)^(?:<<<<<<<|=======|>>>>>>>)')
        table = index.split('## ADR index', 1)[1].split('| Number | Title | Status | Issue |', 1)[1]
        rows = []
        for line in table.strip().splitlines()[1:]:
            if not line.strip():
                break
            self.assertRegex(line, r'^\| `[0-9]{4}` \|', line)
            rows.append(line)
        numbers = [int(row.split('`')[1]) for row in rows]
        self.assertEqual(numbers, sorted(set(numbers)))
        expected_files = sorted(path.name for path in ADR_DIR.glob('[0-9][0-9][0-9][0-9]-*.md'))
        indexed_files = [re.search(r'\]\(([^)]+)\)', row)[1] for row in rows]
        self.assertEqual(indexed_files, expected_files)
        entries = dict(zip(numbers, rows))
        for number, path, issues in ADR_ENTRIES:
            self.assertIn(number, entries)
            row = entries[number]
            for part in (f']({path})', *(f'/issues/{issue})' for issue in issues)):
                self.assertIn(part, row)
            status_line = re.search(r'^Status:\s*(.+)$', sources[number], re.MULTILINE)
            self.assertIsNotNone(status_line, path)
            # Compare lifecycle state words in the Status clause and the index cell.
            status_clause = re.split(r'\bStable issue IDs?:', status_line[1], maxsplit=1)[0]
            adr_states = {m.casefold() for m in LIFECYCLE_STATES.findall(status_clause)}
            index_states = {m.casefold() for m in LIFECYCLE_STATES.findall(row.split('|')[3])}
            self.assertTrue(adr_states, path)
            self.assertEqual(index_states, adr_states, path)

    def test_index_lists_adrs_with_current_status_and_issues_in_order(self):
        self.assert_adr_index(INDEX, ADR_SOURCES)
        self.assertNotIn('is not on this branch', ADR)

    def test_decision_version_and_repository_evidence_revision_are_recorded(self):
        self.assertRegex(ADR, r'(?m)^Version: [1-9][0-9]*\.$')
        self.assertRegex(ADR, r'(?m)^Repository evidence revision: `[0-9a-f]{40}`\. '
                              r'All local evidence cited in this ADR is pinned to this revision\.$')
        paths = {(ADR_DIR / path).resolve() for path in re.findall(r'\]\(([^():]+)\)', ADR)}
        for source in (
            'docs/specifications/GB-T0-S1-system-contract.md',
            'docs/specifications/GB-T5-S1-persistence-recovery-contract.md',
            'docs/specifications/GB-T9-S1-security-privacy-contract.md',
            'docs/adr/0004-editor-and-database-selection.md',
            'apps/api/src/audit-evidence.ts',
            'apps/api/src/resource-admission.ts',
            'apps/api/src/deletion-job.ts',
            'database/migrations/0001_initial_innodb.sql',
        ):
            with self.subTest(source=source):
                self.assertIn(ROOT / source, paths)

    def test_index_accepts_matching_status_changes_for_each_adr(self):
        for number, path, _ in ADR_ENTRIES:
            row = next(line for line in INDEX.splitlines() if line.startswith(f'| `{number:04d}` |'))
            for status in ('Accepted', 'Superseded'):
                with self.subTest(adr=path, status=status):
                    cells = row.split('|')
                    cells[3] = f' {status} '
                    index = INDEX.replace(row, '|'.join(cells))
                    source = re.sub(r'^Status:.*$', f'Status: **{status.lower()}**, 2026-12-26.',
                                    ADR_SOURCES[number], count=1, flags=re.MULTILINE)
                    self.assert_adr_index(index, {**ADR_SOURCES, number: source})
                    cells[3] = ' Deprecated '
                    with self.assertRaises(AssertionError):
                        self.assert_adr_index(INDEX.replace(row, '|'.join(cells)),
                                              {**ADR_SOURCES, number: source})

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
        self.requires('| Daily manifest missed', '| Live accepted head missing, stale or unavailable',
                      'Reject audit-required transitions before acceptance with no effect')

    def test_all_retained_segments_and_append_capacity(self):
        self.requires('every retained segment from independently trusted checkpoints through the live accepted head',
                      'continued audited appends beyond the current 4,096-record model ceiling',
                      'verification of all retained segments after expiry')

    def test_daily_manifest_expiry_preserves_quiet_predecessors(self):
        self.requires('including days when no chain advanced',
                      'unbroken sequence of predecessor links through the trusted current manifest',
                      'retire only a prefix no longer needed by retained anchors',
                      'independently authenticated manifest-chain checkpoint',
                      'first surviving manifest against that checkpoint')
        acceptance = next((line for line in ADR.splitlines() if line.startswith('| T12 manifest retention |')), '')
        for phrase in ('two days with appends separated by a quiet day',
                       'reject pruning the quiet manifest while the earlier anchor is needed',
                       'verify through a permitted prefix retirement'):
            self.assertIn(phrase, acceptance)

    def test_audit_event_expiry_bounds_normal_live_retention(self):
        self.requires('minimum verified age reaches one year',
                      'ordinary history and exports during normal operation and after recovery',
                      'maximum span of 24 hours',
                      'within 24 hours of the youngest event reaching its verified cutoff',
                      'at most 48 hours after an individual event\'s verified cutoff')
        acceptance = next((line for line in ADR.splitlines() if line.startswith('| T12 audit expiry |')), '')
        for phrase in ('two differently aged events in the same segment',
                       'exclude the older event at its cutoff while the younger event remains available',
                       'whole-segment purge deadline'):
            self.assertIn(phrase, acceptance)
        disclosure = next(line for line in ADR.splitlines() if line.startswith('| #322 |'))
        for phrase in ('per-event audit cutoff', '24-hour segment span', '24-hour routine live purge lag'):
            self.assertIn(phrase, disclosure)

    def test_audit_restore_reconciles_retention_before_exposure(self):
        self.requires('Before a recovered generation serves audit history or exports',
                      'independently verify and apply the current expiry and approved hold decisions',
                      'expiry and hold changes since the backup',
                      'Obtain the current inventory of all retained audit segments from that independent evidence',
                      'Verify every inventoried segment, including those at or before the selected checkpoint',
                      'derive the expected history and export from the full inventory',
                      'Keep expired records out of history and exports',
                      'only within its approved scope and custody',
                      'Recheck and reconcile at the exposure fence, ordered against inventory, expiry and hold changes')
        acceptance = next(line for line in ADR.splitlines() if line.startswith('| T12 audit restore |'))
        for phrase in ('expired and was purged after the backup',
                       'inaccessible through history and exports',
                       'retained history verifies from the expiry checkpoint through the live accepted head',
                       'missing older retained records keep recovery isolated',
                       'hold placed or released after the backup',
                       'custody-only evidence can contribute to the integrity proof',
                       'including that evidence in either history or export prevents exposure',
                       'keep recovery isolated'):
            self.assertIn(phrase, acceptance)

    def test_audit_restore_verifies_physical_purge_at_exposure(self):
        gate = next(line for line in ADR.splitlines() if line.startswith('- **Recovery reapplies'))
        for phrase in ('independent evidence for recovered segments past their physical purge deadline',
                       'including segments already purged from live storage',
                       'verify at the exposure fence that overdue and custody-only copies are absent from serving storage and new backup inputs',
                       'only in approved restricted custody'):
            self.assertIn(phrase, gate)
        acceptance = next(line for line in ADR.splitlines() if line.startswith('| T12 audit restore |'))
        for phrase in ('even when both projections are correct',
                       'in serving storage or new backup inputs',
                       'clearance cannot be verified',
                       'approved restricted custody'):
            self.assertIn(phrase, acceptance)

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

    def test_locking_read_alternatives_exceed_writer_grants(self):
        writer = next(line for line in ADR.splitlines() if line.startswith('- **Insert-only database account.'))
        self.assertIn('Deny the writer `LOCK TABLES`', writer)
        locks = next(line for line in ADR.splitlines() if line.startswith('| Row locks '))
        self.assertIn('`FOR UPDATE` requires `SELECT` plus one of `DELETE`, `LOCK TABLES` or `UPDATE`', locks)
        self.assertIn('explicit table locks, which could block unrelated appends', locks)

    def test_same_guild_id_on_reinstall_is_an_assumption(self):
        identifiers = next(line for line in ADR.splitlines() if line.startswith('| Identifiers |'))
        self.assertIn('assume a reinstall can reuse the same guild ID', identifiers)
        self.assertIn('pending verification on Discord', identifiers)

    def test_old_guild_marker_does_not_apply_to_new_install(self):
        self.requires('Discord guild ID alone as insufficient to identify an installation',
                      'bind each guild deletion fence and restore marker to its recoverable installation lifecycle',
                      'fresh install in the same guild after expiry')

    def test_uninstall_purge_binding_protects_fresh_install_on_retry(self):
        self.requires('bind the job ID durably and immutably to the verified guild and old installation',
                      'require current purge authority for that exact job, guild and installation',
                      'at every phase and retry',
                      'Pause with no fence, purge or phase change',
                      'T5 and T9 must prove the durable binding before enabling uninstall purge')
        acceptance = next((line for line in ADR.splitlines()
                           if line.startswith('| T12 uninstall purge |')), '')
        for phrase in ('old purge still pending', 'resume from the last durable phase',
                       'only the old installation remains fenced and is purged',
                       'fresh installation remains readable and writable',
                       'missing or mismatched binding or authority'):
            self.assertIn(phrase, acceptance)
        handoff = (ROOT / 'docs/workstreams/T9.md').read_text()
        self.assertIn('Every phase and retry checks that binding and current authority', handoff)


if __name__ == '__main__':
    unittest.main()
