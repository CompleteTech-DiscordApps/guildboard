"""Guard the proposed ADR's contract obligations; these are not runtime tests."""
from pathlib import Path
import unittest

ADR = (Path(__file__).resolve().parents[2] / 'docs/adr/0300-database-storage-and-recovery.md').read_text()


class ADR0300RegressionTests(unittest.TestCase):
    def test_receipts_and_write_authority(self):
        for text in ('before every receipt or coverage lookup, including retries',
                     'Every receipt-dependent result',
                     'action-specific affirmative write allow through commit',
                     'New writes remain blocked until that fence'):
            self.assertIn(text, ADR)

    def test_current_witness_for_ack_and_outbox(self):
        for text in ('each new ACK and each outbox release',
                     'currently authoritative storage generation',
                     'exact accepted transaction, receipt, event and outbox row',
                     'withholds release and leaves the outcome unresolved'):
            self.assertIn(text, ADR)

    def test_empty_manifest_cut_pin(self):
        for text in ('cut pin is required even for an empty asset manifest',
                     'compaction must preserve the tail needed by every live cut pin',
                     'verify that the owned cut pin and all required asset pins are still live'):
            self.assertIn(text, ADR)

    def test_checkpoint_deletion_race(self):
        for text in ('trusted proof binding it to the exact scoped checkpoint',
                     'recheck current checkpoint authority, board lifecycle and current deletion markers',
                     'Reconcile any newly fenced content and references',
                     'if proof or coverage is unavailable, do not publish'):
            self.assertIn(text, ADR)

    def test_compaction_foreign_key_order(self):
        for text in ('delete eligible delivered outbox rows first',
                     'Pending outbox rows and their events remain protected',
                     'against migration 0001'):
            self.assertIn(text, ADR)

    def test_receipts_survive_lineage_retirement(self):
        for text in ('scoped lineage references for the life of the retained board',
                     'including retired lineages',
                     'separately approved T0-compatible retry and recovery contract'):
            self.assertIn(text, ADR)

    def test_upload_finalization_revalidates(self):
        for text in ('lock the guild capacity row, then the scoped board/policy fence',
                     'current action-specific upload allow under the authority fence',
                     'guild and board deletion fences and lifecycle',
                     'belongs to this upload, is unexpired and covers the actual byte count'):
            self.assertIn(text, ADR)

    def test_expired_quarantine_is_reclaimed_and_charged(self):
        for text in ('reconciles quarantine stages as well as the object directory',
                     'scoped stage ownership, actual bytes and expiry',
                     'reclaims expired abandoned stages only after verifying they cannot still publish',
                     'charged to a finite staging budget until deletion is confirmed'):
            self.assertIn(text, ADR)

    def test_compaction_uses_selected_replay_base(self):
        for text in ('continuous tail from the snapshot chosen as the replay base',
                     'older snapshots and checkpoints remain self-contained restore points',
                     'live pins and authorized replay windows'):
            self.assertIn(text, ADR)
        self.assertNotIn('cut of the oldest snapshot that is kept', ADR)

    def test_tcp_requires_verified_tls(self):
        for text in ('explicit `ssl` configuration', '`rejectUnauthorized: true`',
                     '`verifyIdentity: true`', 'refuses to start if a verified TLS connection cannot be established'):
            self.assertIn(text, ADR)
        self.assertNotIn('TLS verification stays at the driver default', ADR)

    def test_per_migration_journal_preserves_installation(self):
        for text in ('per-migration journal table', 'Preserve `schema_installation` as the installation record for 0001',
                     'each ordered migration ID and immutable digest'):
            self.assertIn(text, ADR)
        self.assertNotIn('reuses the journal that migration 0001 already created', ADR)

    def test_adr_index_entry(self):
        index = (Path(__file__).resolve().parents[2] / 'docs/adr/README.md').read_text()
        row = next((line for line in index.splitlines() if line.startswith('| `0300` |')), '')
        for text in ('[Database storage and recovery](0300-database-storage-and-recovery.md)',
                     'Proposed', '/issues/144', '/issues/180', '/issues/187'):
            self.assertIn(text, row)


if __name__ == '__main__':
    unittest.main()
