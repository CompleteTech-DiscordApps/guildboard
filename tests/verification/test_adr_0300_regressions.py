"""Guard the proposed ADR's contract obligations; these are not runtime tests."""
from pathlib import Path
import re
import unittest

ADR = (Path(__file__).resolve().parents[2] / 'docs/adr/0300-database-storage-and-recovery.md').read_text()


class ADR0300RegressionTests(unittest.TestCase):
    def test_receipts_and_write_authority(self):
        for text in ('before every receipt or coverage lookup, including retries',
                     'Every receipt-dependent result',
                     'action-specific affirmative write allow through commit',
                     'New writes remain blocked until that fence'):
            self.assertIn(text, ADR)

    def test_contention_requires_confirmed_cleanup_before_retry(self):
        failures = ADR.split('Failure behavior:')[1].split('### D4.')[0]
        cleanup, table = failures.split('| Failure | Behavior |')
        for text in ('explicit `ROLLBACK` on the original connection',
                     'Confirm completion before retry or pool reuse',
                     'discard the connection and stop automatic retries',
                     'If `COMMIT` may have been sent'):
            self.assertIn(text, cleanup)
        deadlock = next(line for line in table.splitlines()
                        if line.startswith('| Deadlock (1213) or serialization failure |'))
        self.assertNotIn('Whole transaction rolled back by the engine', deadlock)
        for text in ('Automatic full rollback is unproven on both engines',
                     'Only after confirmed rollback', 'at most three attempts',
                     'steps 1–9'):
            self.assertIn(text, deadlock)
        self.assertIn('1205) | By default only the statement rolls back', table)
        self.assertIn('lose the rollback reply', ADR)

    def test_storage_fault_does_not_prove_rollback(self):
        d3 = ADR.split('### D3.')[1].split('### D4.')[0]
        row = next(line for line in d3.splitlines()
                   if line.startswith('| Disk full or log failure |'))
        self.assertNotIn('The transaction fails', row)
        for text in ('Report failure only with proof that the transaction did not commit',
                     'If the `COMMIT` outcome is unresolved, withhold the ACK',
                     'return `DEPENDENCY_UNAVAILABLE`',
                     'After storage recovers, reconcile using the original scoped `operationId`, digest and preconditions',
                     'backoff before retrying on a full disk'):
            self.assertIn(text, row)

    def test_current_witness_for_ack_and_outbox(self):
        for text in ('each new ACK and each outbox release',
                     'currently authoritative storage generation',
                     'exact accepted transaction, receipt, event and outbox row',
                     'withholds release and leaves the outcome unresolved'):
            self.assertIn(text, ADR)

    def test_release_witness_and_handoff_share_cutover_admission(self):
        interface = ADR.split('### D2.')[1].split('### D3.')[0]
        for text in ('acquire shared release admission',
                     'before validating the witness',
                     'hold both fences through the transport handoff',
                     'a worker that loses admission cannot complete a handoff',
                     'hold release admission for the generation that supplied the verified receipt inventory through handoff'):
            self.assertIn(text, interface)
        cutover = ADR.split('**Storage cutover fence')[1].split('Failure behavior:')[0]
        self.assertIn('close old-generation admission to new writes and releases', cutover)
        self.assertIn('drain admitted handoffs or revoke admission and verify transport exclusion', cutover)
        self.assertIn('pause a new ACK and an outbox release after witness validation', ADR)
        self.assertIn('recovered cut that lacks the operation', ADR)

    def test_permanently_fenced_outbox_work_can_retire(self):
        interface = ADR.split('### D2.')[1].split('### D3.')[0]
        for text in ('transition `pending` to terminal `suppressed`',
                     'Under current storage write admission and the same board/lineage and T9 deletion fences',
                     'permanently ineligible for every permitted delivery',
                     'Recipient-specific denial, temporary failure or uncertain evidence leaves the row pending'):
            self.assertIn(text, interface)
        compaction = ADR.split('**Event compaction.**')[1].split('### D5.')[0]
        self.assertIn('delete eligible terminal outbox rows (`delivered` or `suppressed`) before deleting their events', compaction)
        self.assertIn('preserve the required suppression, deletion and audit evidence', compaction)
        self.assertIn('Preserve original receipts', compaction)
        self.assertIn('a permanently suppressed oldest pending event on an active lineage', ADR)
        self.assertIn('extending the `pending` and `delivered` states in migration 0001', ADR)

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
        for text in ('before deleting their events in foreign-key order',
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
                     'charged to a finite staging budget until removal is durable'):
            self.assertIn(text, ADR)

    def test_compaction_uses_selected_replay_base(self):
        for text in ('continuous tail from the snapshot chosen as the replay base',
                     'older snapshots and checkpoints remain self-contained restore points',
                     'live pins and authorized replay windows'):
            self.assertIn(text, ADR)
        self.assertNotIn('cut of the oldest snapshot that is kept', ADR)

    def test_mysql2_unsigned_bigint_result_modes(self):
        evidence = next(line for line in ADR.splitlines() if line.startswith('| mysql2 3.27.0 '))
        for text in ('`execute()` decodes `BIGINT UNSIGNED`',
                     'With `supportBigNumbers` off, it returns JavaScript numbers',
                     'With only `supportBigNumbers` on, `readInt64()` returns numbers for safe integers and decimal strings otherwise',
                     'With both flags on, it always returns decimal strings',
                     '`lib/parsers/binary_parser.js`', '`lib/packets/packet.js`'):
            with self.subTest(mode_or_source=text):
                self.assertIn(text, evidence)
        decision = ADR.split('### D1.')[1].split('### D2.')[0]
        self.assertIn('`supportBigNumbers` and `bigNumberStrings` both on', decision)

    def test_tcp_requires_verified_tls(self):
        for text in ('explicit `ssl` configuration', '`rejectUnauthorized: true`',
                     '`verifyIdentity: true`', 'refuses to start if a verified TLS connection cannot be established'):
            self.assertIn(text, ADR)
        self.assertNotIn('TLS verification stays at the driver default', ADR)

    def test_tcp_verifies_the_configured_dns_identity(self):
        engines = ADR.split('### D1.')[1].split('### D2.')[0]
        for text in ('Require an explicit DNS hostname for TCP',
                     'reject IPv4 and IPv6 address literals and numeric aliases before connecting',
                     'Pass that same configured hostname to the driver',
                     'The generic `DATABASE_URL` parser is unchanged',
                     'Only an explicitly selected local Unix socket bypasses TCP TLS'):
            with self.subTest(obligation=text):
                self.assertIn(text, engines)

    def test_startup_fails_closed_on_unsafe_durability(self):
        engines = ADR.split('### D1.')[1].split('### D2.')[0]
        self.assertIn('require `innodb_flush_log_at_trx_commit=1` in all cases', engines)
        self.assertIn('require `sync_binlog=1` whenever `log_bin` is enabled', engines)
        self.assertIn('unsafe, missing or unverifiable setting keeps the service isolated', engines)
        self.assertNotIn('`sync_binlog=1` is advised', ADR)

    def test_mysql_requires_redo_at_startup_and_promotion(self):
        engines = ADR.split('### D1.')[1].split('### D2.')[0]
        for text in ('At startup and before promotion, also require MySQL to report `Innodb_redo_log_enabled=ON`',
                     'An off, missing or unverifiable redo status keeps MySQL isolated',
                     'This status check is specific to MySQL',
                     'Keep MySQL redo enabled throughout serving',
                     'Keep `INNODB_REDO_LOG_ENABLE` out of the serving and migration accounts'):
            with self.subTest(obligation=text):
                self.assertIn(text, engines)
        cutover = ADR.split('**Storage cutover fence')[1].split('Failure behavior:')[0]
        self.assertIn('D1 durability gate before promoting the candidate or opening either gate', cutover)
        acceptance = ADR.split('Acceptance for the implementation work')[1]
        self.assertIn('exercise both startup and promotion with redo disabled and otherwise passing flush and sync settings', acceptance)
        self.assertIn('verify the candidate stays isolated and admits no writes or releases', acceptance)

    def test_storage_cutover_excludes_stale_writers_before_commit(self):
        commit = ADR.split('### D3.')[1].split('### D4.')[0]
        before_transaction = commit.split('Begin an explicit transaction')[0]
        self.assertIn('acquire shared write admission', before_transaction)
        for text in ('authority independent of the recoverable SQL state',
                     'hold it until commit or rollback has completed',
                     'close old-generation admission',
                     'drain or forcibly terminate all old writer sessions',
                     'Prevent the old generation from reopening writer access',
                     'If exclusion cannot be verified, the candidate stays isolated',
                     'still has a valid session and can reach the old endpoint'):
            with self.subTest(obligation=text):
                self.assertIn(text, commit)
        self.assertNotIn('check it against the generation the process verified', commit)

    def test_document_restore_verifies_the_serving_cut_before_receipt_lookup(self):
        commit = ADR.split('### D3.')[1].split('### D4.')[0]
        before_lookup = commit.split('verify that the connection and generation')[1].split('4. Look up the receipt')[0]
        for text in ('under the scoped restore fence',
                     'before consulting either receipts or receipt coverage',
                     'exact current serving generation, active lineage and revision for the verified guild and board',
                     'current trusted issuer independently established outside the recoverable state',
                     'Missing, stale or mismatched cut proof returns safe `DEPENDENCY_UNAVAILABLE`',
                     'no acknowledgment, digest conflict or absence result'):
            with self.subTest(obligation=text):
                self.assertIn(text, before_lookup)
        self.assertIn('a stale inventory at a different revision in the same serving generation', ADR)
        self.assertIn('verify neither receipts nor coverage are consulted', ADR)

    def test_commit_checks_new_asset_references_under_deletion_fence(self):
        commit = ADR.split('### D3.')[1].split('### D4.')[0]
        after_decision = commit.split('Run the decision step')[1].split('Write, in foreign-key order')[0]
        for text in ('every asset reference in the proposed event',
                     'every reference added to or changed in the proposed state',
                     'a new attachment to an asset already used elsewhere on the board',
                     'exact canonical state and event to be written',
                     'finalized row in the same guild and board',
                     'trusted asset attribution and current authoritative T9 markers',
                     'Hold the applicable asset and T9 guild, board and subject deletion fences through commit',
                     'Roll back on a fenced or otherwise denied reference',
                     'missing, stale or gapped deletion coverage'):
            with self.subTest(obligation=text):
                self.assertIn(text, after_decision)
        self.assertIn('a fenced asset whose finalized row is retained for history', ADR)
        self.assertIn('a new reference to a different board', ADR)
        self.assertIn('no receipt, event, outbox, state change, acceptance audit or quota effect', ADR)

    def test_shared_store_collection_checks_recovery_pins_outside_restored_sql(self):
        cleanup = ADR.split('**Orphan cleanup.**')[1].split('## Contracts and security implications')[0]
        for text in ('each retained generation and backup that depends on the shared store',
                     'authoritative source independent of the restored SQL cut',
                     'current, complete reachability and pin evidence',
                     'hold this protection through durable removal',
                     'keep final-object collection disabled wherever coverage is missing, stale or incomplete',
                     'Absence from the promoted SQL inventory is insufficient'):
            with self.subTest(obligation=text):
                self.assertIn(text, cleanup)
        self.assertIn('promote an older SQL cut that omits the object, ownership claim and pin', ADR)
        self.assertIn('a surviving external pin protects the bytes', ADR)

    def test_same_identity_retry_preserves_unknown_after_disaster(self):
        commit = ADR.split('### D3.')[1].split('### D4.')[0]
        save_status = commit.split('The save status shown to the user')[1].split('Time:')[0]
        for text in ('authoritative receipt or definitive coverage evidence',
                     'the same identity, digest and preconditions',
                     '`DEPENDENCY_UNAVAILABLE`', 'the outcome can remain unknown indefinitely'):
            with self.subTest(obligation=text):
                self.assertIn(text, save_status)
        handoffs = ADR.split('## Consumer handoffs and acceptance')[1].split('Acceptance for the implementation')[0]
        self.assertIn('Offer deliberate reconciliation after rejoin', handoffs)
        self.assertIn('a new operation ID and current-lineage preconditions', handoffs)
        consequences = ADR.split('## Consequences and follow-up')[1]
        self.assertIn('leave an operation pending indefinitely if receipt coverage is incomplete', consequences)
        self.assertIn('lose the ACK and promote a cut from before the commit', ADR)

    def test_automatic_snapshot_publication_orders_subject_deletion(self):
        snapshots = ADR.split('**Snapshots.**')[1].split('**Named checkpoints.**')[0]
        for text in ('both automatic snapshots and named checkpoints',
                     'trusted proof binding the applied deletion cut',
                     'verify uninterrupted marker coverage through the publication fence',
                     'even when the asset manifest is empty',
                     'regenerate the bytes, manifest and bound proof, or discard',
                     'Use a fresh object reference for reconciled bytes',
                     'before it can serve as a replay base or justify compaction'):
            with self.subTest(obligation=text):
                self.assertIn(text, snapshots)
        compaction = ADR.split('**Event compaction.**')[1].split('### D5.')[0]
        self.assertIn('Serialize each batch with T9 deletion', compaction)

    def test_compaction_proves_replay_from_the_selected_base(self):
        compaction = ADR.split('**Event compaction.**')[1].split('### D5.')[0]
        for text in ('replay from the chosen snapshot through the exact retained tail',
                     'under current T9 deletion rules',
                     'compare the result with the independently established canonical digest of the target projection',
                     'under the compaction and deletion fences before removing any rows',
                     'keep the existing replay path or establish and verify a later safe base before compacting'):
            with self.subTest(obligation=text):
                self.assertIn(text, compaction)
        self.assertIn('a contiguous retained event edits an element removed from the base', ADR)
        self.assertIn('a replay failure or digest mismatch leaves the prefix intact', ADR)

    def test_asset_and_snapshot_destinations_are_immutable(self):
        assets = ADR.split('### D5.')[1].split('## Contracts and security implications')[0]
        for text in ('[DEC-0010]', 'assets and snapshots share one object namespace',
                     'unique across both object kinds', 'atomic no-clobber installation',
                     'same-directory hard link', 'same scoped owner and exact publication intent',
                     'verify length and SHA-256 and sync the file and directory again',
                     'A different owner or mismatched object is a conflict',
                     'never replaces or deletes the occupied destination'):
            with self.subTest(obligation=text):
                self.assertIn(text, assets)
        self.assertNotIn('Rename into `objects/`', assets)

    def test_shared_store_retry_uses_ownership_independent_of_restored_sql(self):
        publication = ADR.split('**Immutable publication.**')[1].split('**Accepted content.**')[0]
        for text in ('authoritative ownership record independent of the recoverable SQL inventory',
                     'serialize allocation, installation, retry and cleanup against that record',
                     'durably bind the verified stage identity to its claim before installing',
                     'durable evidence binding the actual installation to the same scoped owner and exact publication intent',
                     'A new SQL claim and matching bytes cannot prove who installed an occupied name',
                     'Missing or unverifiable installation evidence blocks publication'):
            with self.subTest(obligation=text):
                self.assertIn(text, publication)
        self.assertIn('retry the new claim after a crash with identical bytes in a different scope', ADR)
        self.assertIn('a genuine exact retry with surviving installation proof can succeed', ADR)

    def test_cutover_reestablishes_staging_charges_before_admission(self):
        cutover = ADR.split('**Storage cutover fence')[1].split('Failure behavior:')[0]
        self.assertIn('staging admission closed until D5 verifies complete staging charges', cutover)
        self.assertIn('**Staging admission at cutover.**', ADR)
        staging = ADR.split('**Staging admission at cutover.**')[1].split('**Accepted content.**')[0]
        for text in ('every surviving quarantine and publication stage',
                     'installed objects whose SQL publication cannot be verified',
                     'reconcile or conservatively charge',
                     'authoritative finite staging budget',
                     'Hold the staging admission fence through reconciliation and reopening',
                     'Keep staging admission closed wherever coverage is incomplete'):
            with self.subTest(obligation=text):
                self.assertIn(text, staging)
        self.assertIn('Promote a SQL cut that predates the reservations for surviving stages', ADR)
        self.assertIn('Verify no new stage can consume the lost reservations as fresh capacity', ADR)

    def test_stage_removal_is_durable_before_releasing_capacity(self):
        staging = ADR.split('**Staging admission at cutover.**')[1].split('**Accepted content.**')[0]
        self.assertIn('until durable removal or verified publication transfers the installed bytes', staging)
        self.assertIn('restart of the same storage generation', staging)
        self.assertIn('apply the staging admission fence and the same reconciliation rules before reopening staging', staging)
        cleanup = ADR.split('**Orphan cleanup.**')[1].split('## Contracts and security implications')[0]
        self.assertRegex(cleanup, r'sync its containing directory[^.]+only then durably release the staging-budget charge')
        for text in ('Hold the ordered publication fence across removal and charge release',
                     'This also applies to stage removal after successful publication',
                     'An already absent entry still requires a successful directory sync',
                     'keep the charge if durable removal cannot be verified'):
            with self.subTest(obligation=text):
                self.assertIn(text, cleanup)
        acceptance = ADR.split('Acceptance for the implementation work')[1]
        self.assertIn('Crash after unlink and before directory sync, then restart the same generation', acceptance)
        self.assertIn('a reappearing stage still consumes headroom before any new stage is admitted', acceptance)

    def test_new_shard_directory_entries_are_durable_before_publication(self):
        publication = ADR.split('**Immutable publication.**')[1].split('**Accepted content.**')[0]
        for text in ('Before either an asset or a snapshot can gain a SQL reference',
                     'sync the parent of every newly created directory',
                     'up to a verified durable ancestor',
                     'Apply this check on exact retries too',
                     'Finding an existing directory does not prove its entry is durable'):
            self.assertIn(text, publication)
        self.assertIn('first publication into a new shard for both object kinds', ADR)
        self.assertIn('after the shard sync but before the parent sync', ADR)

    def test_upload_finalization_orders_subject_deletion(self):
        upload = ADR.split('**Upload protocol (finalization).**')[1].split('**Read.**')[0]
        self.assertIn('bind the stage to the trusted, server-derived attribution', upload)
        finalization = upload.split('5. In one SQL transaction')[1].split('6. Return')[0]
        for text in ('serialize finalization through commit with applicable T9 subject deletion',
                     'using the bound stage attribution and current authoritative markers',
                     'a covering marker or missing, stale or gapped marker coverage blocks publication'):
            self.assertIn(text, finalization)
        self.assertIn('Check the applicable T9 fences in the source and destination scopes', upload)
        self.assertIn('a subject marker recorded after validation while ordinary upload permission still passes', ADR)

    def test_png_cannot_bypass_the_animation_pixel_limit(self):
        content = ADR.split('**Accepted content.**')[1].split('**Quota.**')[0]
        for text in ('PNG is accepted only as a static image',
                     'reject PNGs containing `acTL`, `fcTL` or `fdAT` chunks',
                     'even if the default image alone decodes successfully',
                     'validate every frame and enforce the 40,000,000-pixel limit cumulatively'):
            self.assertIn(text, content)
        self.assertIn('an animated PNG with a valid canvas and excessive total frame pixels', ADR)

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

    def test_adr_index_preserves_proposals_in_order_after_merge(self):
        directory = Path(__file__).resolve().parents[2] / 'docs/adr'
        index = (directory / 'README.md').read_text()
        rows = re.findall(r'^\| `(\d{4})` \| \[.*?\]\(([^)]+)\)', index, re.MULTILINE)
        expected = sorted((path.name[:4], path.name)
                          for path in directory.glob('[0-9][0-9][0-9][0-9]-*.md'))
        self.assertEqual(rows, expected)
        self.assertNotRegex(index, r'(?m)^(?:<<<<<<<|=======|>>>>>>>)')
        self.assertIn('[Activity interface stack and UI behaviour](0400-activity-interface.md)', index)


if __name__ == '__main__':
    unittest.main()
